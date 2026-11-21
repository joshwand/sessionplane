---
id: TASK-31.4
title: Detect quota exhaustion and fall back to the next profile
status: Done
assignee:
  - '@claude'
created_date: '2026-08-26 18:51'
updated_date: '2026-11-21 09:45'
labels: []
dependencies:
  - TASK-31.2
  - TASK-31.3
parent_task_id: TASK-31
ordinal: 55000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Close the loop: when a run fails because the current profile is out of quota, retry it on the next profile in the fallback list instead of leaving a dead session.

Detection has to key off a real signal - an HTTP status or a structured error field from the runner - rather than matching on error message text, since message wording is not a contract. Both runners surface failures through onStatus(error, detail) (packages/daemon/src/runners/runner.ts:13,35) into Session.statusDetail (packages/protocol/src/types.ts:69-79), which is where the classification belongs.

The switch must be legible: the session records which profile it ran on and what triggered the change, so a user reading a transcript later can tell that a fallback happened. Coordinate the retry and backoff semantics with TASK-32, which owns the broader timeout behaviour; if that task lands first, reuse its classification rather than adding a second one. Spend and quota display wording belongs to TASK-23 and is out of scope.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Quota and usage-limit exhaustion is classified from a status code or structured error field, not by matching error message text
- [ ] #2 A run that exhausts its primary profile is retried on the next profile in the fallback list
- [x] #3 The session records which profile it ran on and what caused each switch
- [x] #4 Fallback terminates with a clear error once every profile in the list is exhausted, with no retry loop
- [x] #5 A non-quota failure does not trigger fallback and still surfaces as an error
- [x] #6 Tests cover exhaustion of the primary, exhaustion of every profile, and a non-quota error
- [x] #7 Falling back translates both the primary and subagent model designations into the next profile catalog by canonical name, and skips a profile that cannot serve an equivalent for either
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Two implementation briefs then review, partitioned so packages/extension (claimed by @codex for 31.3) is untouched.

Brief 1, structured error plumbing and classification (AC 1, and the runner half of AC 5): RunnerEvents.onStatus gains an optional structured error payload {httpStatus?, errorCode?, errorType?}; both runners populate it from what the substrate actually hands them, established by live probe (a deliberately bad OpenRouter key produces an auth failure whose shape proves the plumbing; quota shapes are then unit-tested on the structure, never message text). A pure classifier in a new packages/daemon/src/provider-fallback.ts maps the payload to 'quota' | 'other' from status codes and structured fields only.

Brief 2, fallback chain and wiring (ACs 2, 3, 4, 6, 7): sessions.create and sessions.resume gain an ordered profileFallbacks list carrying each entry's own secret, held in daemon memory only. sessions.send buffers the live turn so an exhausted run can be replayed. On a quota-classified error the daemon re-attaches the same substrate session on the next entry, translating primary and subagent ids by canonical name via translateModelId, skipping any entry that cannot serve an equivalent for both; it records activeProfileId and a profile-history entry on the Session record plus a legible statusDetail sentence per switch. Chain exhausted ends with a clear error and no retry loop; a non-quota error leaves the existing path untouched.

Deliberate scope: one attempt per profile in order, no backoff (TASK-32 owns timeout/backoff policy and is an empty stub today, recorded as the coordination point); profile history lives on the session record, not written into substrate transcripts; a free-text model override with no canonical mapping causes skips per AC 7 rather than a guessed id.

Verification: pure-classifier and chain unit tests; RPC-level tests that the fallback secret is never echoed; a live bad-key run proving a structured status reaches the daemon and does not trigger fallback (the AC 5 live check); pnpm build and pnpm -r test at the end.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Coordination: TASK-32 (better quota timeout handling) is an empty stub with no ACs, so there is no classification to reuse; 31.4 implements its own minimal structured classification and flags backoff policy as TASK-32's to add. Claimed by @claude while @codex holds 31.3 in packages/extension; 31.4 stays in packages/daemon and packages/protocol.

## Brief 1 + Brief 2 implemented; adversarial review found blocking defects. ACs deliberately left unchecked.

Commits: 0bda106 (Brief 1: RunnerStatusError on onStatus, both runners, pure classifier in packages/daemon/src/provider-fallback.ts), df528cc + 9c9da84 + fbe7d94 (Brief 2: profileFallbacks on sessions.create/resume, turn buffering, quota interception, nextFallbackEntry, activeProfileId + profileHistory).

Full workspace suite verified by the orchestrator, not relayed: 1876 passed / 2 skipped, zero failures (baseline before this work was 1857/2). pnpm build clean across all 6 packages. packages/extension untouched.

Brief 1 live probe evidence (real, executed): codex app-server with a deliberately invalid OPENROUTER_API_KEY. The retry-time `error` notification carries codexErrorInfo {responseStreamDisconnected: {httpStatusCode: 401}}, but by turn/completed that has collapsed to the bare string "other" and the status code is gone. CodexRunner therefore captures httpStatus off the earlier notification and carries it forward. This 401 case is the AC 5 live evidence: an auth failure classifies as 'other' and does not trigger fallback.

NOT DONE - no live evidence exists for the quota/fallback path itself. Every quota scenario is synthetic, driven through a CapturingRunner against the shape the 401 probe established. A real quota-exhausted key has never been through this chain.

### Blocking defects found by adversarial review (Opus), high severity, several corroborated by direct reading of server.ts:2519-2554

1. The exhausted runner is never stopped on switch (server.ts:2521). It is removed from the runners map but stop()/interrupt() is never called. A failed result does not end the ClaudeSdkRunner consume loop, so the old query and its child process stay alive holding a closure keyed to the same session id. When the orphan later emits 'exited', server.ts:2420 deletes the NEW runner: the session silently detaches mid-turn and the next sessions.send throws "has no runner; resume first". Also interleaves stale deltas and double-counted spend, can re-enter handleQuotaFailure to burn another chain entry, and leaks one claude subprocess per switch.

2. handleQuotaFailure is not serialized against itself. Invoked as void from the status closure (server.ts:2337) and awaits twice (:2509, :2542). The comment at :2549-2552 asserting it cannot overlap is false. Two close-together quota errors both read the same profileChainIndex, both push history, both attach: two live runners on one session id, buffered turn sent twice. No in-flight guard exists.

3. The re-attach drops `fresh` (start options built at :2536-2541). sessions.create starts with fresh: true, which makes the SDK use sessionId: rather than resume:. The fallback always takes the resume: branch, so the headline AC 2 case - a brand-new session whose first turn 429s - resumes a substrate session that may never have been written, and lands in failFallback. The RPC test cannot catch this: CapturingRunner.start ignores fresh entirely.

4. Replay uses this.runners.get(sessionId) and discards attach()'s return value (:2553-2554). attach() remaps profileChains/profileChainIndex/profileHistoryEntries on a Codex id change but not bufferedTurns, so the user's turn is silently dropped with no error and history lands under the pre-remap id.

5. Quota classification is narrower than the providers this feature targets. QUOTA_HTTP_STATUSES is {429} only. OpenRouter answers an out-of-credit key with 402, so a spent OpenRouter key classifies as 'other' and never falls back - the primary real-world case AC 2 describes. QUOTA_ERROR_TYPES is an empty set, making the errorType branch at provider-fallback.ts:51 dead code, and errorType is the only structured field CodexRunner reliably populates at turn/completed. Codex quota detection is therefore not wired at all.

Medium/low findings also recorded: bufferedTurns never cleared after a successful replay (stale turn can re-execute); profileChains holding plaintext secrets is not cleared by publishRemoved or stopRunnersUnder, so secrets outlive the run and the maps grow unbounded (nothing is persisted to disk or echoed over RPC - decorate exposes only profile.id, verified); a sessions.send arriving mid-switch is rejected and lost, or delivered out of order; AC 7's subagent designation is read from the profile default rather than the live selection, so the second hop translates from the wrong id; profileHistory is published by reference into the lastPublished cache.

### AC verdict as of this note
AC 1 met (no message-text path, directly or indirectly; errorCode comes from the SDK's closed SDKAssistantMessageError union). AC 4 met (profileChainIndex advances monotonically, recursion bounded by chain length). AC 5 met, with real RPC coverage and the live 401. AC 7 met apart from the second-hop drift. AC 2 met in the mocked path only - defects 1, 3, 4 make it unreliable against real runners. AC 3 partially met (records live in daemon memory only). AC 6 met as written, but the fake runner ignores fresh, never stops, and never remaps its session id, which is exactly why the tests pass while 1, 3 and 4 are live.

All seven boxes left unchecked. Awaiting Alex's decision on fix scope; no fixes attempted.

## Round 2: review findings fixed, then a second review found four more. Work stopped at a clean tree on session quota exhaustion (2026-08-27).

Commits this round, all verified before the next: 13daf14 (HTTP 402 classified as quota), fcb51ee + 781a0b0 + b49967a (four real-runner defects), 6d0b8cf (six medium/low defects), 3338b15 (test race).

State at stop: HEAD 3338b15, working tree clean. Full workspace suite green TWICE, run by the orchestrator not relayed: 1887 passed / 2 skipped. pnpm build clean across all 6 packages. Daemon package 492 passed / 2 skipped, re-verified after reverting a partial edit (see below).

What round 2 fixed, with per-defect regression tests each confirmed FAILING against pre-fix code:
- Superseded runner now disposed via stop(), plus a per-session runnerEpoch generation counter checked by isLive() in all 9 event closures in attach(). A first attempt using runners-map membership was discarded: it broke the legitimate case of an errored runner self-recovering without a re-attach (status-detail-rpc.test.ts).
- runnerFresh map carries the original fresh:true into the fallback attach.
- quotaFailureInFlight set guards handleQuotaFailure per session id, cleared in a finally.
- bufferedTurns remapped on Codex id change; replay goes through the runner attach() returned; buffer cleared on a running->idle TRANSITION (not bare idle, which would wipe the in-progress replay since a runner reports idle the instant it starts).
- clearFallbackChainState() called from publishRemoved, stopRunnersUnder, close().
- pendingSendsDuringSwitch: sessions.send queues instead of throwing during a switch, flushed in order after the replay.
- liveSubagentModel tracks the actually-running subagent designation, fixing second-hop translation drift.
- decorate() publishes a copy of profileHistory rather than the live array.
- HTTP 402 added to QUOTA_HTTP_STATUSES (OpenRouter insufficient-credits, Anthropic billing_error), sourced from provider docs with URLs in comments; 401/403 confirmed non-quota with negative tests.
- Test race removed: CapturingRunner exposes started/stoppedPromise/waitForSendCount(n) and a FIFO nextRunnerStarted(); 7 tests rewritten to await runner state directly instead of a proxy session update. Proven under deliberate CPU load (12 `yes` processes on 12 cores), 5 consecutive green runs.

### OPEN - four high-severity findings from the second adversarial review (Opus, against HEAD 3338b15). NOT FIXED. This is the next agent's work.

F1 (high) The epoch guard has a hole in the detach window. runnerEpoch is bumped inside attach() (server.ts:2444-2446), but handleQuotaFailure calls attach() only at :2752, after `await findSessionAnywhere` (:2705) and `await oldRunner.stop()` (:2733). Through that window the superseded runner's closures still pass isLive(). A ClaudeSdkRunner whose result carried the 429 can emit a further running then idle from its consume loop while stop() drains (claude-sdk.ts:284,315,321). The idle-after-running branch at server.ts:2493-2496 deletes bufferedTurns; the replay at :2765 then finds nothing, sends nothing, and the switch completes silently with the user's turn gone and NO error. Fix: bump the epoch at the top of handleQuotaFailure, before any await.

F2 (high) A hung stop() wedges the session permanently. server.ts:2733 is `await oldRunner.stop().catch(() => undefined)` - the .catch covers a throw, nothing covers non-resolution. ClaudeSdkRunner.stop() ends in `await this.consumeLoop?.catch(...)` (claude-sdk.ts:566), unbounded when the subprocess is wedged, which is a plausible neighbour of the quota failure that caused the switch. quotaFailureInFlight then stays set forever, so every subsequent sessions.send takes the queue branch (:1183-1189), returns {ok:true} to the caller, and appends to a map nothing will flush. The session accepts input indefinitely and does nothing with it. Fix: bound the wait with a named-constant timeout and proceed; the F1 epoch bump is what makes proceeding safe. A partial edit adding QUOTA_SWITCH_STOP_TIMEOUT_MS = 5_000 was reverted when the agent was killed - recreate it.

F3 (high) Queued sends are silently leaked on every terminal path. handleQuotaFailure has three post-flag returns - chain exhausted (:2691), no known cwd (:2708), reattach failed (:2756) - all calling failFallback. The finally at :2785 clears only quotaFailureInFlight; pendingSendsDuringSwitch is never flushed, errored, or cleared, and failFallback (:2790-2806) does not touch it. The caller already received {ok:true}. Scenario: send "hello", 429 arrives, send "still there?" mid-switch, last profile exhausts - both the RPC caller and the session record say the second turn was accepted, and it is dropped with no diagnostic. Fix: account for queued turns on every terminal path; the error statusDetail must name the undelivered turns. Open question for the fixer: whether a queued send should reject at the RPC level instead of returning {ok:true}.

F4 (high) The leaked queue re-fires on a later switch. applyProfileChain (server.ts:1858-1868) clears profileHistoryEntries and bufferedTurns on every create/resume but not pendingSendsDuringSwitch. After F3: user resumes, sends turn B, hits a quota error, switch succeeds, and the flush at :2773-2783 delivers the stale turn from the previous failed run, then installs it as bufferedTurns. Fix: clear it in applyProfileChain.

### OPEN - lower severity, same review
F5 (medium) Provider secrets outlive the run. profileChains holds plaintext secrets and is cleared only by publishRemoved, stopRunnersUnder, close(). A session that simply ends (runner exits, transcript stays) keeps its chain and secrets in daemon memory until the daemon dies, one entry per session, no eviction. Confirmed NOT persisted to disk and NOT echoed over RPC (decorate publishes only profile.id; the RPC test checks every response and notification). Needs a decision from Alex: clearing on ordinary runner exit means an exited-then-resumed session loses its chain until the client re-supplies it.
F6 (low) Epoch ABA: clearFallbackChainState deletes runnerEpoch (:1888), so the next attach() computes 1 again and a still-live runner from a previous epoch-1 attach would be judged live. A process-global monotonic counter removes it.
F7 (low) stopRunnersUnder (:2347) iterates [...this.runners]; during a switch the session has no entry there, so worktree removal skips it and attach() then starts a subprocess with cwd inside the directory being deleted.
F8 (low) sessions.send queues mid-switch but sessions.interrupt (:1204) and sessions.stopTask (:1212) still throw NotAttached for the same window, so cancelling a switching session errors.
F9 (low) Cosmetic status flap from F1's window: an `exited` broadcast mid-switch, immediately followed by the new runner's `starting`.

### Test coverage honesty
Would catch a regression: dropped fresh (rpc test :436 reads startedWith.fresh), old runner not stopped (:408 awaits stoppedPromise), id remap losing the buffered turn (:493), double-switch on racing errors (:456), second-hop subagent drift (:624, constructed so pre-fix code exhausts the chain), secret leakage (:388), mid-switch send ordering (:578, holds the switch open with a gate on start()).
Would NOT catch: F1 (no test emits a stray status from the old runner in the detach window), F2 (CapturingRunner.stop() cannot hang or throw), F3/F4 (no test queues a send then exhausts the chain), F5, F6, F7. The uncovered set is exactly the terminal and slow paths.

### AC verdict at stop - all seven still unchecked
AC1 met. AC2 met in code with F1 as a live lost-turn risk, and still never exercised by a real quota run. AC3 partially met: activeProfileId and profileHistory exist and are published but live in daemon memory only and vanish on restart; the switched-FROM profile appears only in prose statusDetail, not as a structured field. AC4 met, marred by F3. AC5 met, with an RPC test and the live 401 probe. AC6 met as written; the fake runner now honours fresh, records stop(), and can remap its id, closing the gap that hid round 1's defects. AC7 met including the second-hop case.

Still no live evidence for the quota path itself. The only live probe remains the 401 auth failure from Brief 1. Accepted gaps unchanged: no backoff (TASK-32), Codex QUOTA_ERROR_TYPES empty for want of an observed real quota shape, OpenRouter 429 treated as quota though documented as transient rate-limiting (worth revisiting with TASK-32).

## Round 3: F1-F5 fixed and regression-tested (2026-08-27)

Commits: 80d62d1 (fix, packages/daemon/src/server.ts), c7aa889 (test, packages/daemon/test/provider-fallback-rpc.test.ts).

F1: runnerEpoch now bumped at the top of handleQuotaFailure, before any await, closing the detach-window hole.
F2: oldRunner.stop() bounded by new QUOTA_SWITCH_STOP_TIMEOUT_MS (5s); switch proceeds regardless once F1's epoch bump makes a late stop() safe.
F3: pendingSendsDuringSwitch drained on all three terminal paths (chain exhausted, no known cwd, reattach failed) via a new describeUndeliveredSends() helper; statusDetail gets an explicit "(N queued turn(s) not delivered: switch failed before it could be sent)" clause. RPC-level {ok:true} unchanged.
F4: applyProfileChain now also clears pendingSendsDuringSwitch.
F5 (Alex's decision, implemented as specified): clearFallbackChainState now runs on ordinary runner exit ('exited' status only, not 'error', so a non-quota error's statusDetail can still name the profile it happened on — this scoping was needed to keep the existing "does not fall back on a non-quota error" test passing).

Tests: one regression test per defect (F1-F5) added to provider-fallback-rpc.test.ts, extending CapturingRunner with strayDuringStop, hangOnStop, and failStartAfterGate. All five confirmed FAILING against pre-fix code (HEAD 38b6e4c's server.ts swapped in temporarily) and passing after — F1 lost the buffered turn, F2 timed out at 5s, F3/F4 both read true where false expected, F5 read true where false expected. Full failure output captured during the session.

Daemon suite: 497 passed / 2 skipped (baseline 492/2 + 5 new tests), full workspace suite not run by this agent per its brief (orchestrator's job).

NOT in this round's scope, still open from the prior review: F6 (epoch ABA via a process-global counter), F7 (stopRunnersUnder races a switch's cwd), F8 (interrupt/stopTask still throw NotAttached mid-switch), F9 (cosmetic exited/starting status flap). AC boxes left unchecked; no live quota-path evidence still exists (only the Brief-1 401 auth probe).

## Round 4: F6-F9 fixed (2026-08-28)

These four were committed but never written up; this note closes that gap. Commits 5f91977, 242d182, 990f9f6, ca5d1a1, each with regression coverage in packages/daemon/test/provider-fallback-rpc.test.ts.

F6 (5f91977): runnerEpoch is now drawn from a single process-global monotonic counter instead of a per-session map entry that clearFallbackChainState could delete and let attach() recompute as 1. An epoch value is never reused for any session id regardless of when the map entry is cleared, so a still-live runner from a prior epoch-1 attach can no longer pass isLive() against a new attach.

F7 (242d182): stopRunnersUnder iterated only [...this.runners], and a session between handleQuotaFailure removing its old runner and the replacement's attach() has no entry there, so worktree teardown skipped it and the pending attach() could start a subprocess with cwd inside the just-deleted directory. It now waits out any in-flight quota switch whose session cwd falls under the target, via a new waitForQuotaSwitch/quotaSwitchWaiters pair resolved from handleQuotaFailure's finally block. After the wait the session either has the replacement runner (stopped normally) or nothing (switch failed, session already ended in error).

F8 (990f9f6): sessions.interrupt and sessions.stopTask threw NotAttached for the same mid-switch window sessions.send queues into. Semantics chosen: interrupt is a request to cancel the run, so mid-switch it abandons the switch — the replacement runner still attaches, since there is no way to stop that once under way, but is interrupted the instant it does, via a new abandonedSwitches set that handleQuotaFailure consults right after its own attach() succeeds, skipping the replay and queue flush entirely. stopTask names one task id and task ids never carry across a switch even when it succeeds (RunnerState.tasks), so mid-switch it now reports TaskNotFound rather than NotAttached: accurate rather than merely non-erroring, and with no effect on the switch.

F9 (ca5d1a1): test only, no production change needed. 'F9: no terminal status flap reaches the client during a quota switch' asserts the client sees no exited-then-starting sequence mid-switch.

Verification at this point: pnpm build clean across all 6 packages; full workspace suite 1907 passed / 2 skipped (protocol 45, session-view 73, transcript 211, webview 777, daemon 512 + 2 skipped, extension 289). Daemon's count grew from the 497/2 of round 3 as F6-F9's tests landed.

## Merge of main into the branch (2026-08-28)

Merge commit 990cb06. main and task-31-provider-profiles had diverged at merge-base 7ad72ef (v0.1.11): the branch was 39 commits ahead, main 4 ahead. Three of main's four (7ede594 TASK-43 daemon.json unlink, 37d87d0 webview tooltip close-on-id, 90c461a v0.1.12) already existed on the branch under the same messages with different SHAs (ac2bc82, 7bf9c95, f19d508) and merged without conflict. The fourth, 2fb305c 'docs(backlog): record detached design and follow-ups', was backlog-only and genuinely absent from the branch.

Two conflicts, both backlog-only and both in the same shape: task-17 and task-17.2 each had an updated_date bump and an added Implementation Notes block on main against a branch-side edit elsewhere in the file. Resolved by taking main's side of each conflicted hunk while keeping the branch's auto-merged content in the rest of the file; both files re-read cleanly through the backlog CLI afterwards. No product code conflicted.

Post-merge verification: pnpm build clean across all 6 packages, full workspace suite 1907 passed / 2 skipped, identical to the pre-merge run.

## AC verification pass (2026-08-28)

Evidence run: `pnpm --filter @vsagent/daemon exec vitest run test/provider-fallback.test.ts test/provider-fallback-rpc.test.ts --reporter=verbose` — Test Files 2 passed (2), Tests 40 passed (40). 16 pure classifier/nextFallbackEntry tests, 24 end-to-end over a real websocket RPC connection against an in-memory fake Runner. Test bodies were read to confirm each asserts its criterion rather than merely being named for it.

CHECKED:

AC1 — classifyProviderError (provider-fallback.ts:77-85) reads only httpStatus, errorCode, errorType. No path in the 132-line file reads error.message; confirmed by reading the whole file, not inferred from grep. Tests provider-fallback.test.ts:25-70 cover 429 and 402 to quota, rate_limit and billing_error codes to quota, 401 and 403 to other, and empty/undefined payloads to other.

AC4 — provider-fallback-rpc.test.ts:363-383 fails runner 0 then runner 1 and asserts runners stays at length 2 (no third attempt), status 'error', statusDetail matching /exhausted/. Backed by server.ts:2822-2827, where nextFallbackEntry returning undefined leads to failFallback with an 'exhausted after N profile(s)' message and a return.

AC5 — provider-fallback-rpc.test.ts:385-401 fails runner 0 with httpStatus 401 and asserts runners stays at length 1 (no fallback attempt at all), status 'error', statusDetail unchanged at 'bad credentials', activeProfileId still 'primary'. Corroborated by the Brief-1 live probe: a real codex app-server run under a deliberately invalid OPENROUTER_API_KEY produced a genuine 401 that classified as 'other' and did not fall back.

AC6 — the three required scenarios are three distinct top-level it() blocks, the same tests cited for AC2, AC4 and AC5.

AC7 — proven at both layers. Pure layer, provider-fallback.test.ts:90-142: one test skips an entry serving neither designation, another skips an entry serving the primary but not the subagent, each asserting the landed entry has both designations translated to the new catalog's ids. RPC layer, provider-fallback-rpc.test.ts:403-423 (a profile with no canonical overlap never gets a runner started) and :661-726, which constructs a fallback profile whose declared subagentModel has no counterpart in the next hop's catalog, proving the second hop translates from liveSubagentModel (server.ts:2819) rather than the entry's declared default.

LEFT UNCHECKED, with reasons:

AC2 — met in code and proven at the RPC layer (provider-fallback-rpc.test.ts:330-361 asserts a second runner starts with the fallback profile's secret and model 'fallback/opus', and that the buffered turn is re-sent), but every quota scenario to date drives a CapturingRunner rather than a real provider. The only live probe that has ever run against this code is Brief 1's 401 auth failure, which exercises the non-fallback path. Deliberately left unchecked pending a run with a genuinely quota-exhausted key, per the standing decision in this task not to check AC2 on synthetic evidence alone.

AC3 — partially met, unchanged from the round-2 verdict. What exists: Session.activeProfileId and Session.profileHistory (protocol/src/types.ts:152,160,171), the latter an array of {profileId, statusDetail, at}. Two gaps. First, storage is in-memory only — profileHistoryEntries is a Map at server.ts:326, overlaid onto the outward Session at server.ts:884-895 and cleared on teardown at :1947, :1982, :3115; no persistence call touches it or activeProfileId, so both vanish on daemon restart. Second, the switched-FROM profile is not a structured field: ProfileSwitchRecord carries only the destination profileId, and the origin appears solely inside the prose sentence built at server.ts:2830-2832. The RPC test asserts it by regex-matching that string for both profile names, there being no fromProfileId field to read. Needs Alex's call on whether that is acceptable as shipped.

## Live quota probe, 2026-08-29 — the real spent-key path does NOT fall back

Alex supplied a real OpenRouter key with its total credit limit set to 0. This is the first time the quota path has been exercised against a real provider rather than a CapturingRunner. The result contradicts the design assumption.

Key state confirmed via GET https://openrouter.ai/api/v1/key: HTTP 200, `limit: 0, limit_remaining: 0, usage: 0, is_free_tier: false`. A genuinely spent key, not a bad one.

Three live captures, all against that key:

1. OpenAI-compat surface, POST /api/v1/chat/completions, models anthropic/claude-sonnet-4 and openai/gpt-4o-mini:
   HTTP 403, body {"error":{"message":"Key limit exceeded (total limit). Manage it using ...","code":403}}
2. Anthropic-compat surface, POST /api/v1/messages (the surface the Claude harness actually uses, per resolveProfile setting ANTHROPIC_BASE_URL=https://openrouter.ai/api):
   HTTP 403, body {"type":"error","error":{"type":"permission_error","message":"Key limit exceeded (total limit) ...","error_type":"permission_denied"}}
3. End-to-end through the real claude CLI with ANTHROPIC_BASE_URL=https://openrouter.ai/api, ANTHROPIC_AUTH_TOKEN=<the spent key>, ANTHROPIC_API_KEY='', --model anthropic/claude-haiku-4.5 --output-format stream-json. The result message carried:
     api_error_status: 403
     error: 'authentication_failed'
     subtype: 'success'
     result: 'Failed to authenticate. API Error: 403 Key limit exceeded (total limit) ...'

Capture 3 is the decisive one. buildStatusError (packages/daemon/src/runners/claude-sdk.ts:85-92) reads exactly these fields: errorType from result.subtype, httpStatus from result.api_error_status when subtype is 'success', errorCode from the assistant error. So the RunnerStatusError this real failure produces is:

  { errorType: 'success', httpStatus: 403, errorCode: 'authentication_failed' }

Run that through classifyProviderError (provider-fallback.ts:77-85): 403 is not in QUOTA_HTTP_STATUSES {429, 402}; 'authentication_failed' is not in QUOTA_ERROR_CODES {rate_limit, billing_error}; QUOTA_ERROR_TYPES is empty. Classification is 'other'. No fallback is attempted.

### Consequence for AC2
A real, exhausted OpenRouter key does not trigger the fallback chain. AC2's headline real-world case fails in production despite passing every synthetic test, because the tests inject httpStatus 429/402 directly rather than the shape a real provider emits. AC2 stays unchecked, and now for a proven reason rather than merely an unverified one.

### Why this is not a one-line fix
OpenRouter distinguishes two different exhaustion conditions:
  - account out of credits -> HTTP 402 (documented, and already classified as quota)
  - per-key spend cap reached -> HTTP 403 'permission_error' / 'permission_denied'
Only the first is handled. The second is structurally indistinguishable from a genuine authorization failure: the 403 body carries type 'permission_error' and error_type 'permission_denied', the same fields a revoked or wrong key would produce, and through the Claude SDK both collapse to errorCode 'authentication_failed'. The only thing separating them is the literal string 'Key limit exceeded', and matching on that is precisely what AC1 forbids.

Adding 403 or 'authentication_failed' to the quota sets is therefore not an option: it would make every bad-credential failure trigger a pointless walk down the whole fallback chain, breaking AC5, which has its own live 401 evidence and a negative test.

The round-2 note recording '401/403 confirmed non-quota with negative tests' was correct as far as authorization goes, but it was reasoning from provider docs rather than from a real spent key, and it missed that OpenRouter overloads 403 for spend caps.

### Options for closing the gap (needs Alex's decision, nothing implemented)
a. Pre-flight the credential: OpenRouter's GET /api/v1/key returns structured `limit` and `limit_remaining` fields, so the daemon could check limit_remaining === 0 on a 403 and classify from that structured field rather than from message text. Real mechanism, satisfies AC1, but adds a provider-specific probe and a network round trip on the error path.
b. Accept and document the gap: only account-level credit exhaustion (402) triggers fallback; per-key spend caps do not. Cheapest, but leaves the case a user is most likely to hit, since setting a per-key budget is the natural way to cap a fallback profile.
c. Revisit alongside TASK-32, which owns retry and backoff policy and would need the same classification.

### Still not captured
QUOTA_ERROR_TYPES remains empty. The Codex-harness errorType for a real quota failure was not captured, because this key fails at 403 before any quota-shaped error is produced. A genuine 402 (account with zero credits, as opposed to a key with a zero limit) was also not reproducible with this key.

## AC3 closed by persisting the record (2026-08-29)

Alex's call on the round-2 AC3 gap: 'it doesn't need to be highly structured, do the minimum to make sure it's persisted.' So the in-memory-only limitation is fixed and the prose-statusDetail limitation is accepted as shipped — ProfileSwitchRecord keeps its {profileId, statusDetail, at} shape and no fromProfileId field was added.

Commits: 2f0f503 (persistence), 436e274 (its tests), 0297dcf (a defect in the above, plus a test de-flake).

Mechanism: a new packages/daemon/src/profile-fallback-store.ts writes ~/.vsagent/profile-fallback-history.json, mapping sessionId to {activeProfileId, profileHistory}. This mirrors registration.ts's existing read/write-JSON-under-vsagentDir idiom rather than introducing a second persistence style; a search of the daemon package confirmed no per-session durable metadata store already existed to reuse. Restored in listen(), written at the switch, and following the Codex session-id remap so a record is never orphaned under a dead id.

Defect found and fixed in review of that work (0297dcf): the first implementation dropped the persisted record from clearFallbackChainState, which fires on ordinary runner exit and on worktree teardown as well as on session removal. Since a session's transcript is normally read after the session has ended, that erased the record in precisely the case it exists to serve — only an outright daemon crash left anything behind, which is why the original round-trip test had to deliberately avoid calling close(). The record is now dropped only from publishRemoved, where the session and transcript are genuinely gone, and from applyProfileChain, which installs a new chain over it.

Verification. Three tests in provider-fallback-rpc.test.ts:
- 'persists activeProfileId/profileHistory to disk with no secret, and restores them after a restart'
- 'follows a session-id remap: the persisted record moves with the id, not left orphaned'
- 'keeps the persisted record after an ordinary runner exit and a clean daemon shutdown' (added with 0297dcf)
The third was confirmed FAILING against the pre-fix code by temporarily restoring the forgetPersistedProfileFallback call in clearFallbackChainState: the store file was emptied, so reading it back raised 'Unexpected end of JSON input'. It passes after.

No secret on disk, checked against the real artifact rather than asserted: the round-trip test reads the actual file with readFileSync after a switch and asserts the string contains neither PRIMARY_SECRET nor FALLBACK_SECRET before parsing it. Structurally, saveProfileFallbackStore only ever receives {activeProfileId, profileHistory}, and the plaintext-bearing profileChains map is never passed to it.

Daemon package: 515 passed / 2 skipped, up from the 512/2 baseline by the 3 new tests.

## AC2 deferred to TASK-32 (Alex's call, 2026-08-29)

The 403 spend-cap classification gap proven by the live probe is now recorded on TASK-32, which owns retry and backoff policy and needs the same classification work. TASK-31.4's AC2 stays UNCHECKED: the fallback chain is correct and fully tested for the errors it recognises, but the real-world OpenRouter exhaustion signal is not one of them, so the criterion is not honestly met by this task alone. It should be checked when TASK-32 closes the classification gap and a real exhausted key is seen to switch profiles end to end.

## Test-suite hang: a real close() defect, not flakiness (2026-08-29)

Commit 8416575. Chased because the daemon package suite intermittently hung one test in roughly two runs of four, both before and after this session's other changes.

Symptom: 'stops the exhausted runner on switch, and a late exited from it does not detach the session' hung at await nextRunnerStarted() (provider-fallback-rpc.test.ts:486) until the test deadline, rather than failing an assertion. It passed in isolation and failed only under the concurrent load of a full-package run.

Cause, confirmed by reproduction under 12-core synthetic load with temporary markers in both files rather than by inspection: DaemonServer.close() never waited for an in-flight handleQuotaFailure. handleQuotaFailure deletes the old runner from this.runners before the replacement attaches (server.ts:2953-2954), so a session mid-switch has no entry there and close()'s stop loop skips it entirely. close() then synchronously cleared quotaFailureInFlight and the rest of the bookkeeping maps while the switch's own continuation was still running, unawaited, inside attach() and its fs writes.

In the RPC test file that leaked across tests. A previous test's abandoned continuation eventually reached attach() -> factory() -> pushRunner(), pushing a phantom runner into the module-level runners array that beforeEach had already reset for the NEXT test. The phantom landed at runners[0], the new test's own primary runner at runners[1], so the test called fail() on a foreign already-detached runner, no quota failure was ever raised on its real one, and nextRunnerStarted() waited forever. The markers proved it: the previous test's session id printed under vitest's stderr header for the new test.

This is a production defect, not a test artifact. close() could return with a quota switch still running in the background, touching maps the method had just torn down. The test harness's pushRunner/nextRunnerStarted design is sound and its doc comment about not needing a fast path still holds.

Fix: close() now waits out every session in quotaFailureInFlight via the existing waitForQuotaSwitch helper before any teardown, mirroring what F7 already did for stopRunnersUnder.

Verified: 6 consecutive full daemon-package runs under deliberate 12-core load (load average ~228), all 54 files passed, exit 0 each time; then 3 further unloaded runs by the orchestrator, 515 passed / 2 skipped each.

## Final verification (2026-08-29)

pnpm build clean across all 6 packages. Full workspace suite run twice by the orchestrator, exit 0 both times, identical counts: protocol 45, session-view 73, transcript 211, webview 777, daemon 515 + 2 skipped, extension 289 — 1910 passed / 2 skipped. That is the 1907/2 baseline plus exactly the 3 persistence tests added this session; nothing was lost or disabled to get there.

Preceding that, 6 consecutive daemon-package runs under deliberate 12-core CPU load and 3 more unloaded, all green, covering the previously intermittent switch tests.

[5f0c0403-87b4-4294-82f2-a75901c026b3] REOPENED: adversarial review on 2026-08-30 found the persisted fallback store does not close the restart gap it was built for. server.ts overlay() (line 905) resolves activeProfileId from the in-memory profileChains first, falling back to profileFallbackStore; both in-memory maps are empty after a daemon restart. The only path that creates a store entry is the quota-switch branch at line 2923 (line 1980 is the disk loader, 2798/2799 an id remap), so a session that ran on its primary profile and never fell back has no persisted record, and after a restart overlay() publishes activeProfileId: undefined. applyProfileChain (line 2011) compounds it by calling forgetPersistedProfileFallback unconditionally on every create and resume. The store doc comment at line 1974 claims to close exactly this gap; it closes it only for sessions already mid-fallback. This blocks TASK-31.6 AC4, which assumed the daemon half was done. Fix: persist activeProfileId when the chain is installed, not only when a switch occurs.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Fixed restart-persistence defect on branch fix-31.4-restart-persistence, commit dafddee (packages/daemon only, protocol untouched). Root cause: profileFallbackStore was only populated on quota switch; applyProfileChain unconditionally forgot any persisted record on every create/resume without writing a new one for the primary profile, so a session that never fell back had no disk record and overlay() published activeProfileId undefined after a restart wiped profileChains/profileChainIndex. Fix: applyProfileChain now writes activeProfileId=chain[0].profile.id with profileHistory=[] to the store the moment a chain installs, and only forgets the persisted record when chain is undefined.

[5f0c0403-87b4-4294-82f2-a75901c026b3] Tests: added packages/daemon/test/provider-fallback-rpc.test.ts case 'persists activeProfileId for a session that never fell back, and restores it after a restart' - confirmed it fails against pre-fix server.ts (ENOENT, store file never written) via git stash, then passes after the fix; also asserts no PRIMARY_SECRET/FALLBACK_SECRET substring on disk. Verified: pnpm exec vitest run test/provider-fallback-rpc.test.ts -> 28/28 passed (ran 3x, no flake). Full packages/daemon suite: pnpm exec vitest run -> 516 passed, 2 skipped, no regressions. pnpm --filter @vsagent/daemon run build -> tsc -b + esbuild clean. Did not run full pnpm -r test or touch packages/extension/webview (out of scope per brief). Task left In Progress, acceptance criteria not checked, branch fix-31.4-restart-persistence not merged, no terminal status set.

[5f0c0403-87b4-4294-82f2-a75901c026b3] The restart-persistence fix merged to main at 70d303a (fix commit dafddee) is not represented by any acceptance criterion on this task: AC1-AC7 all concern quota classification and switching, none covers activeProfileId surviving a daemon restart. This task needs a new AC for that before it can be finalized honestly. AC2 also remains unchecked and deferred to TASK-32, which is still an empty stub with no criteria of its own. Verified tonight: daemon suite 516 passed / 2 skipped, up from 515, exactly the one test added; the new test was proven to fail against pre-fix code by stashing server.ts, and asserts no secret reaches the persisted store file.

[01a07812-63a6-7af0-9697-6335a841bf8c /root; executor: codex] Remaining-work clarification after TASK-44: the daemon accepts and tests profileFallbacks and now retains session env across supplied fallback entries. The extension still does not populate profileFallbacks on create/resume; parsing fallbackProfiles settings alone does not make UI-started sessions fall back. Track that client integration under TASK-31 AC4, including secure resolution of each fallback profile's env/credentials. TASK-32's real exhausted-key classification/acceptance gap also remains. TASK-44 completion and its synthetic/local RPC tests do not close either gap. Existing status and acceptance boxes retained.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: closed by owner decision with AC2 unticked. Daemon side (classification, chain, history, canonical model translation) is merged and tested. Remaining: extension never sends profileFallbacks (new follow-up task) and HTTP 403 'Key limit exceeded' classification (TASK-32). Restart-persistence fix 70d303a has no AC.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Daemon-side provider fallback: structured quota classification, ordered profileFallbacks chain with canonical model translation, activeProfileId and profileHistory persisted across restarts, termination when all profiles are exhausted. Verified at merge by the full workspace suite. AC2 (retry on next profile end to end) is not met: the extension does not send profileFallbacks, tracked in the follow-up task, and 403 'Key limit exceeded' is not classified as quota (TASK-32).
<!-- SECTION:FINAL_SUMMARY:END -->
