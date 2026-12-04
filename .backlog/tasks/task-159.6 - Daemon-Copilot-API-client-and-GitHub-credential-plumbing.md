---
id: TASK-159.6
title: Daemon Copilot API client and GitHub credential plumbing
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-03T16:23:33Z'
updated_date: '2026-12-04T01:54:47Z'
labels:
  - copilot
  - daemon
dependencies:
  - TASK-159.3
parent_task_id: TASK-159
ordinal: 346152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The TASK-159.3 proxy needs a real upstream and a token. This subtask adds the daemon side that supplies them, per the approved design _memory/knowledgeBase/designs/copilot-claude-transport.md (sections 2 to 4): an in-memory GitHub credential holder, CAPI discovery and catalog, the 401 refresh path, and the copilot-proxy transport that launches Claude SDK sessions against the proxy.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The GitHub token reaches the daemon only through copilotInference.setCredential over the authenticated loopback WebSocket and lives in daemon memory; it is never written to disk or placed in the SDK child environment
- [ ] #2 When the gh CLI token source is selected the daemon reads the token by running gh, with no automatic fallback between token sources
- [ ] #3 The CAPI base URL is discovered from copilot_internal/user, cached for 30 minutes keyed by a hash of the token, and invalidated on token change or an upstream 401/403
- [ ] #4 An upstream 401 sends credentialNeeded and retries once if the token changed, otherwise the session gets a clear sign-in error; a 403 is not retried
- [ ] #5 GET /v1/models returns Messages-capable Claude models from the CAPI catalog in SDK form
- [ ] #6 A copilot-proxy transport in provider-profile.ts, behind the feature flag, sets ANTHROPIC_BASE_URL, a per-session ANTHROPIC_AUTH_TOKEN and the ANTHROPIC_DEFAULT_*_MODEL and ANTHROPIC_SMALL_FAST_MODEL variables from enabled catalog models, falling back to the primary model when no Haiku is enabled
- [ ] #7 Daemon status reports Copilot inference availability using the shared availability states
- [ ] #8 Unit tests cover the credential holder, discovery cache invalidation, the 401 refresh path and the transport environment
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Increment A (branch task-159.6-capi-client): daemon CAPI client: in-memory GitHub credential holder, gh CLI reader, discovery from copilot_internal/user with 30-minute cache keyed by token hash and invalidation, CAPI model catalog fetch, a CopilotUpstream implementation for the proxy, and the 401 refresh-and-retry-once path. Unit tests against a fake GitHub/CAPI server.
2. Increment B: protocol and daemon RPCs copilotInference.setCredential and credentialNeeded, the feature flag, and daemon status availability.
3. Increment C: copilot-proxy transport in provider-profile.ts, proxy lifecycle and credential issue/revoke at runner start/stop, default-model environment variables from the catalog, /v1/models route.
Each increment is merged into the feature branch after review and verification.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] increment A (agent: Sonnet subagent, worktree task-159-6a, commit 44ebc62 on task-159.6-capi-client): added copilot-credential.ts (GitHubCredentialHolder, readGhToken), copilot-capi.ts (CopilotApiClient discovery/catalog/upstream), proxy 401 refresh hooks in copilot-proxy.ts; 24 new tests, tsc -b clean, 1411 passed/5 skipped in daemon suite after build. Left: increments B and C.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] increment A review fixes: token-scoped invalidation, catalog 403/404, coalesced requestFresh, dispose(), discovery retry on token change, https-only endpoints.api, 403-after-retry hook; 9 new tests. proxy 33 + capi 24 + credential 9 pass, tsc -b clean.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Verification evidence: increment A (Copilot API client, credential holder, proxy 401 path)

**Intent:** give the proxy a real upstream: an in-memory GitHub token, a gh CLI token reader, Copilot API discovery and model catalog, and a refresh-and-retry-once path on an expired token.

**Verdict:** for increment A, AC #2, #3 and #4 are met; AC #8 is met for the parts built so far. AC #1, #5, #6 and #7 belong to increments B and C and are not started. Increment A was also run against the real GitHub and Copilot APIs (below).

Code: branch `task-159.6-capi-client`, commits 44ebc62 and 5e74300 (fixes from an adversarial Sonnet review). Files in `packages/daemon`: `src/copilot-credential.ts`, `src/copilot-capi.ts` (new), `src/copilot-proxy.ts` (401/403 hooks), tests `test/copilot-credential.test.ts`, `test/copilot-capi.test.ts`.

Commands run by the orchestrator:
- `pnpm -r --filter '@sessionplane/daemon...' build`: exit 0
- `pnpm exec tsc -b`: exit 0
- `pnpm exec vitest run test/copilot-proxy.test.ts test/copilot-capi.test.ts test/copilot-credential.test.ts`: exit 0, `Tests 66 passed (66)` (proxy 33, capi 24, credential 9)
- Full daemon suite in one run: exit 0, `Test Files 130 passed | 2 skipped (132)`, `Tests 1420 passed | 5 skipped (1425)`. Baseline on the feature branch: 1387 passed; 1420 = 1387 + 33 new tests.

## Live run against real GitHub and Copilot

A throwaway script (`/tmp/proxy-evidence/live6a.mts`, not committed) loaded the compiled modules, read the user's token with `readGhToken()`, and drove the client and proxy. Exit 0. Output:

```
readGhToken(): returned a token of length 40 (value not printed)
getBaseUrl(): https://api.individual.githubcopilot.com
getCatalog():
  claude-fable-5.1   enabled=false policyState=disabled
  claude-fable-5.2   enabled=false policyState=disabled
  claude-fable-5     enabled=false policyState=disabled
  claude-haiku-5.5   enabled=true policyState=enabled
  claude-opus-5.5    enabled=false policyState=disabled
  claude-opus-5      enabled=false policyState=disabled
  claude-sonnet-5.5  enabled=true policyState=enabled
  claude-sonnet-5    enabled=true policyState=enabled
  claude-haiku-4.5   enabled=true policyState=enabled
real request through proxy: status=200 model=claude-haiku-4-5-20251001 text="pong" usage={... "input_tokens":15,"output_tokens":5 ...} copilot_usage.total_nano_aiu=4000000
proxy.getUsage: {"requests":1,"inputTokens":15,"outputTokens":5,"cacheReadInputTokens":0,"cacheCreationInputTokens":0,"totalNanoAiu":4000000, ...}
bad token: CopilotApiError kind=signed-out status=401 message="GitHub rejected the Copilot token"
```

The request cost 4,000,000 nano-AIU, which is 0.004 credits. A separate raw fetch of the model list confirmed the catalog fields the parser relies on: `supported_endpoints` is a string array containing `/v1/messages`, `name` is present, and `policy.state` is `enabled` or `disabled`.

## AC #2: gh CLI token source, no automatic fallback

| Scenario | What happened | Result |
| --- | --- | --- |
| Real gh, logged in | `readGhToken()` returned a 40-character token, value not printed | Pass |
| gh missing, not logged in, timeout, other failure | unit tests: `GhTokenError` codes `gh-missing`, `gh-not-logged-in`, `gh-timeout`, `gh-failed` | Pass |
| stderr never in error messages | unit test | Pass |
| Runs without a shell | `execFile('gh', ['auth','token','--hostname','github.com'])`, checked by reading code and by the reviewer | Pass (code reading) |

No fallback exists in this code: the holder has a single requester, and increment B chooses it from the setting.

## AC #3: discovery from copilot_internal/user, 30-minute cache by token hash, invalidation

| Scenario | What happened | Result |
| --- | --- | --- |
| Real discovery | `https://api.individual.githubcopilot.com` | Pass |
| Real bad token | `kind=signed-out status=401` | Pass |
| Cache hit, TTL expiry, shared in-flight request | unit tests | Pass |
| Background refresh before expiry | unit test: no refresh at 20 ms, exactly one at about 70 ms (300 ms TTL, 250 ms lead) | Pass |
| Invalidation on token change, discovery 401/403/404, catalog 401/403/404, upstream 401/403 | unit tests | Pass |
| A late failure for an old token does not wipe the newer token's cache | unit test | Pass |
| Token change during discovery retries with the new token; a stale result is not cached | unit test | Pass |
| A non-https `endpoints.api` is rejected and the URL is not logged | unit test | Pass |

## AC #4: upstream 401 refreshes the token and retries once only if it changed; 403 not retried

| Scenario | What happened | Result |
| --- | --- | --- |
| 401, then a fresh token arrives | one retry with the new token and the same request body (unit test asserts the body) | Pass |
| 401 with the token unchanged, or no fresh token in time | `401 authentication_error` with `SIGN_IN_REQUIRED_MESSAGE`, no retry | Pass |
| Retry also returns 401 | sign-in error, no second retry | Pass |
| 403 | passed through, discovery invalidated, no retry; a retry returning 403 also invalidates | Pass |
| Concurrent 401s | one shared fresh-token request (unit test) | Pass |

Increment B sends the `credentialNeeded` notification, so a real refresh from VS Code is not yet exercised.

## AC #8 (partial): unit tests

The credential holder, discovery cache invalidation and the 401 refresh path are covered (66 Copilot tests). Tests for the transport environment come with increment C.

## Deviations from the design

- `getCatalog()` returns every Messages-capable Claude model with an `enabled` flag. Increment C filters on it.
- The proxy now replaces any upstream 401 with the sign-in error, even when the upstream has no refresh hook.
- `CopilotUpstream` gained `onUnauthorized(rejectedToken)` and `onForbidden(rejectedToken)`.

## Unverified

- A fresh token arriving from VS Code sign-in (needs increment B).
- Status codes for an account without Copilot (403 or 404 is still the design's assumption; this account has Copilot).
- The real `defaultExecFile` error paths (gh missing, not logged in) were tested only with an injected exec.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] increment B (agent: Sonnet subagent, worktree task-159-6b, commit 847f364 on task-159.6-rpcs-status): protocol copilotInference.setCredential, credentialNeeded event, capabilities.copilotInference, DaemonStatus.copilotInference; daemon copilot-inference.ts (CopilotInferenceService) wired in server.ts behind SESSIONPLANE_COPILOT_INFERENCE=1. 16 new tests; tsc -b clean in protocol and daemon; protocol 85 passed; daemon 1436 passed/5 skipped. Left: increment C.

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] increment B review fixes: generation guard on setCredential/gh refresh, transient gh failures keep token, one broadcast per setCredential, status() non-blocking with background probe and new checking state, token/login validation (max 4096), extra tests. copilot-inference tests 30 passed, tsc -b clean (protocol, daemon).

[6d5b6303-e3d9-43ea-923c-f6cf01f0a64a] Verification evidence: increment B (credential RPCs, feature flag, daemon status)

**Intent:** let the extension hand the GitHub token to the daemon in memory (or have the daemon read it from gh), ask for a fresh one when needed, and report Copilot availability in daemon status, all behind a feature flag.

**Verdict:** AC #1 (token reaches the daemon only through `copilotInference.setCredential` and stays in memory) and AC #7 (daemon status reports availability) are met, as is AC #2's gh wiring. Verified in a real daemon process. AC #5 and #6 belong to increment C.

Code: branch `task-159.6-rpcs-status` (cut from increment A), commits 847f364 and 3d6fa66 (fixes from an adversarial Sonnet review: a generation guard so a late gh read cannot overwrite a newer or cleared credential, transient gh failures keep the token, non-blocking status with a `checking` state, token validation). Files: `packages/protocol/src/{types,rpc,events}.ts`, `packages/daemon/src/copilot-inference.ts` (new), `packages/daemon/src/server.ts`, `packages/daemon/test/copilot-inference.test.ts` (30 tests).

Commands run by the orchestrator:
- `pnpm -r build`: exit 0; `pnpm exec tsc -b` in packages/daemon: exit 0
- `pnpm -r test` (whole workspace, with ANTHROPIC_API_KEY, OPENAI_API_KEY and OPENROUTER_API_KEY unset): exit 0. protocol 85, session-view 75, transcript 259, webview 1195, daemon 1450 passed / 5 skipped, extension 770 passed. Daemon baseline on increment A was 1420; 1450 = 1420 + 30 new.
- With those keys set, 2 extension tests in `test/agent-profile-picker.test.ts` fail. They fail identically on main and on the feature branch, and pass with the keys unset: the tests read the real environment. This is unrelated to this work.

## Live run in a real daemon

A throwaway script (`/tmp/proxy-evidence/live6b.mjs`, not committed) started the built daemon (`packages/daemon/dist/daemon.js`) in a fresh temporary `SESSIONPLANE_HOME`, connected to `/rpc` with the token from its `daemon.json`, called the RPCs, stopped the daemon, and then searched every file in that home for the user's real gh token. Both runs exited 0, and no test daemon was left running.

Flag off (`SESSIONPLANE_COPILOT_INFERENCE` unset):

```
flag off; daemon pid 69988; SESSIONPLANE_HOME /tmp/sp-copilot-home-HwQE4N
[964ms] daemon.status capabilities.copilotInference=undefined copilotInference={"state":"disabled","message":"Copilot inference is off; start the daemon with SESSIONPLANE_COPILOT_INFERENCE=1 to enable it"}
[1003ms] setCredential {source:'gh'} -> {"code":-32601,"message":"Copilot inference is off; start the daemon with SESSIONPLANE_COPILOT_INFERENCE=1 to enable it"}
files under SESSIONPLANE_HOME: 3; daemon.log bytes: 234; files containing the real gh token: 0
```

Flag on (`SESSIONPLANE_COPILOT_INFERENCE=1`):

```
flag on; daemon pid 90266; SESSIONPLANE_HOME /tmp/sp-copilot-home-bewp51
[921ms] daemon.status capabilities.copilotInference={"rpcVersion":1} copilotInference={"state":"signed-out","message":"No GitHub token; sign in to GitHub from the extension or run gh auth login"}
[1550ms] setCredential {source:'gh'} -> {"status":{"state":"checking","source":"gh","message":"Checking Copilot availability"}}
  notification daemon.status params keys=["status","seq"] copilotInference={"state":"checking","source":"gh","message":"Checking Copilot availability"}
  notification daemon.status params keys=["status","seq"] copilotInference={"state":"available","source":"gh"}
[5557ms] daemon.status copilotInference={"state":"available","source":"gh"}
[5561ms] setCredential {source:'vscode', token:<bad dummy>} -> {"status":{"state":"checking","source":"vscode","message":"Checking Copilot availability"}}
[8571ms] daemon.status copilotInference={"state":"signed-out","source":"vscode","message":"GitHub rejected the token; sign in again"}
[8573ms] setCredential with whitespace token -> {"code":-32602,"message":"copilotInference.setCredential token or login is empty, too long, or has whitespace or control characters"}
[8574ms] setCredential {clear:true} -> {"status":{"state":"signed-out","source":"vscode","message":"No GitHub token; sign in to GitHub from the extension or run gh auth login"}}
files under SESSIONPLANE_HOME: 3; daemon.log bytes: 234; files containing the real gh token: 0
```

## AC #1: token reaches the daemon only through setCredential, in memory only

| Scenario | What happened | Result |
| --- | --- | --- |
| Flag off | `daemon.status` reports `disabled` with no capability; `setCredential` returns -32601 naming the env var | Pass |
| `setCredential {source:'gh'}` | daemon ran gh itself; status went `checking` then `available` | Pass |
| `setCredential {source:'vscode', token}` with a bad dummy token | status went `checking` then `signed-out` "GitHub rejected the token; sign in again" | Pass |
| Token with whitespace | -32602 InvalidParams | Pass |
| `clear: true` | `signed-out`, "No GitHub token" | Pass |
| Token on disk | 0 of 3 files under SESSIONPLANE_HOME contain the real gh token, daemon.log included | Pass |
| Token in responses, notifications or status | absent from all output above; unit tests assert the same for responses, notifications and daemon.log (which they first check is non-empty) | Pass |
| Late gh read after a newer set or a clear | unit tests: the result is dropped | Pass |

## AC #2: gh source with no automatic fallback

| Scenario | What happened | Result |
| --- | --- | --- |
| Real gh | `available` (live run) | Pass |
| gh-not-logged-in or gh-missing | unit test: holder cleared, AuthRequired with a fixed message | Pass |
| gh-timeout or gh-failed | unit test: existing token kept, error returned | Pass |
| VS Code source needs a fresh token | unit test: `credentialNeeded` broadcast; none after a clear | Pass |

## AC #7: daemon status reports Copilot availability

| Scenario | What happened | Result |
| --- | --- | --- |
| Capability advertised only with the flag on | `{"rpcVersion":1}` on, `undefined` off | Pass |
| States | `disabled`, `signed-out`, `checking`, `available` seen live; `no-copilot` and `unavailable` by unit test | Pass |
| Status does not wait on the network | `setCredential` returned `checking` at once; the final state arrived in a `daemon.status` notification | Pass |

## Deviations from the design

- The design reuses the TASK-160 availability names, but that code is not on this branch. `CopilotInferenceState` (`disabled`, `signed-out`, `no-copilot`, `unavailable`, `checking`, `available`) is defined in the protocol package and must be merged with TASK-160's type when both reach main.
- Clearing is an explicit `clear: true` flag. With source `gh` the extension sends no token.
- Any authenticated daemon connection can set or clear the credential. That matches the daemon's one-token trust model.

## Unverified

- `no-copilot` against a real account without Copilot.
- A real `credentialNeeded` round trip with VS Code (TASK-159.4 builds the extension side).
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-12-04T01:15:29Z

---

executor: claude
session: 6d5b6303-e3d9-43ea-923c-f6cf01f0a64a
starting: increment A delegated to a Sonnet agent in .claude/worktrees/task-159-6a

---
<!-- COMMENTS:END -->
