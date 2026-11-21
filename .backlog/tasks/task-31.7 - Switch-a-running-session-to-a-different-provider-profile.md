---
id: TASK-31.7
title: Switch a running session to a different provider profile
status: Done
assignee:
  - '@claude'
created_date: '2026-08-31 00:02'
updated_date: '2026-11-21 22:50'
labels: []
dependencies:
  - TASK-31.4
  - TASK-31.5
documentation:
  - _memory/knowledgeBase/designs/session-profile-selection.md
parent_task_id: TASK-31
type: feature
ordinal: 64000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Once a session is running, the only thing that can move it to another provider is the automatic quota fallback. A user who wants to move a live session onto a different endpoint has to start a new session and lose the conversation.

Add a profile picker to the composer toolbar beside the existing model and permissions selects (packages/webview/src/ComposerToolbar.tsx:169), wired through a new profiles.set RPC that mirrors models.set. Unlike a model change, a profile change cannot apply to the next turn on the same runner: base URL and credential are process environment, so the runner has to be stopped and reattached. The picker is therefore disabled while the session is running.

Daemon-side this is mostly a refactor before it is a feature. handleQuotaFailure in packages/daemon/src/server.ts already performs the whole switch - in-flight guard, runnerEpoch bump, ProfileSwitchRecord, profileFallbackStore write, chain index move, stop, attach, replay of the buffered turn - and everything from the history record onward is common to both callers.

Design, including the three decisions the manual path faces that the quota path does not (which model the new runner starts on, what happens to the fallback chain, and switching to unprofiled): _memory/knowledgeBase/designs/session-profile-selection.md (live switch section).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The composer toolbar offers the profiles serving the session agent plus an unprofiled row, with the current one selected
- [x] #2 Selecting a profile stops the runner and reattaches it under the new endpoint, credential and model, keeping the conversation
- [x] #3 The picker is disabled while the session is running, with a tooltip saying why, and a manual switch requested during an in-flight quota switch is refused rather than queued
- [x] #4 The switch is recorded in profileHistory as user-initiated, distinguishable from a quota fallback
- [x] #5 The new runner keeps the running model when the target catalog has a canonical equivalent, and otherwise starts on the target primary model, saying which in the recorded detail
- [ ] #6 After the switch the fallback chain is the chosen profile followed by the configured fallbacks minus that profile, in configured order
- [x] #7 Switching to the unprofiled row clears the chain and reattaches on the CLI existing auth
- [x] #8 The extension updates its stored session-to-profile mapping so a restart re-resolves the profile switched to, not the one created with
- [x] #9 The shared switch path is extracted from handleQuotaFailure with the existing fallback tests still passing unchanged
- [x] #10 No secret is written to the profile fallback store or any log line
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Brief A (protocol + daemon, worktree): extract switchProfile(sessionId, entry, statusDetail) from handleQuotaFailure with existing fallback tests unchanged; add profiles.set RPC beside models.set; manual path installs chain [chosen, ...configured fallbacks minus chosen], translates model by canonical else target primaryModel with statusDetail saying which; unprofiled clears chain and reattaches under UNCONFIGURED; refuse while running or during in-flight quota switch; history record marked user-initiated; no secrets persisted or logged. (AC2-7, AC9, AC10 daemon side)
2. Brief B (webview only, parallel with A): profile <select> in ComposerPickers beside model/permissions, fed by host message {type:profiles}, posts {type:setProfile}; disabled unless idle with tooltip; detail line shows resulting model; check toolbar at narrow widths. (AC1, AC3 UI)
3. Brief C (extension, after A merges): push profiles list per session agent plus unprofiled row, handle setProfile by resolving profile/secret/fallbacks and calling profiles.set, update sessionProfiles on success. (AC1, AC8)
4. Orchestrator: merge, full build + pnpm -r test, adversarial review, reconcile session-profile-selection.md and systemArchitecture.md.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[89d2fc44-9323-4cbc-9aa8-a2bacc1bb991] TASK-46 (explicit stop/restart of a session runner) needs the same extraction this task lists as AC #9: the shared stop-and-reattach path inside handleQuotaFailure. Whichever task is picked up first should do the extraction; the other builds on it. Do not extract it twice.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / webview-brief] Implemented the webview half only: bridge.ts ComposerProfileOption type and the profiles/setProfile message contract (host to webview type profiles with profiles and currentProfileId; webview to host type setProfile with profileId); a profile select id=profile-select in ComposerPickers (ComposerToolbar.tsx) mirroring the model select, hidden unless a real non-unprofiled profile exists, disabled unless the session is idle with a tooltip explaining the restart, with optimistic selection that re-syncs and reverts on a fresh profiles message; App.tsx wiring (state, session-switch reset, message handler, postMessage callback); style.css text-overflow ellipsis on toolbar-pickers select for the third picker at narrow widths. 11 new tests plus the 26 existing composer-toolbar tests pass unchanged (37 of 37); full webview suite 903 of 903; tsc noEmit clean. Did not touch packages/extension (host side, separate brief) or packages/daemon/protocol. Commits on branch worktree-agent-ae622455eb59a1a34: 04666ca (message contract and picker), 5c373ff (tests and CSS).

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / daemon-brief] Checkpoint 1 done, committed 1fcf56a on this worktree branch. Extracted switchProfile(sessionId, provider, entry, statusDetail, opts) from handleQuotaFailure in packages/daemon/src/server.ts (history record, profileFallbackStore write, chain index, stop old runner, attach new, replay/flush). handleQuotaFailure keeps classification/nextFallbackEntry/exhaustion message. switchProfile owns the quotaFailureInFlight guard add/delete and runnerEpoch bump itself rather than a caller-side finally, to avoid a one-microtask-tick regression that broke the chain-exhaustion test (found and fixed in this checkpoint). Added profiles.set RPC shape and SessionNotIdle error code to packages/protocol/src/rpc.ts, and ProfileSwitchRecord.kind of type manual to packages/protocol/src/types.ts. provider-fallback-rpc.test.ts plus provider-fallback.test.ts, 45 tests, pass unchanged. Next: profiles.set daemon handler and new tests.

Daemon-brief work finished (protocol + daemon scope only): checkpoints 1-3 committed on this worktree branch as 1fcf56a, 523a2d7, 583105a. Full daemon suite run once: 5 pre-existing failing test files (test/jobs-rpc.test.ts, test/managed-jobs-rpc.test.ts, 27 tests) fail identically against the v0.3.4 baseline server.ts, confirmed by swapping the baseline file back in and rerunning them in isolation, so they are environmental (a job-supervisor process spawn issue in this sandbox), not a regression from this change. All provider-fallback and new profiles.set tests pass: 52/52. Typecheck clean on protocol and daemon. Extension/webview wiring (AC1, AC3 UI disabled state, AC8 SessionProfiles update) is out of this briefs scope and untouched.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / daemon-fix-brief] Fixed three confirmed review defects in a worktree (branch worktree-agent-abc7a2370f4399588, commit 241cf31): (1) AC5 gap - translateLiveModel now falls back to matching the live model against target.catalog by id/canonical before target.primaryModel, for both primary and subagent, when there is no `from` profile (unprofiled origin) or no canonical translation; uses entryForId/modelIdFor from packages/protocol/src/providers.ts. (2) check-then-act race - setProfile now claims quotaFailureInFlight synchronously right after its idle/in-flight checks (before any await), tracked via a local guardOwnedHere flag so only an early-exit path that never reaches switchProfile releases it itself; once switchProfile is called its own try/finally owns the release, unchanged. (3) unprofiled switch-to-no-profile queue gate - the three mid-switch gates on sessions.send/interrupt/stopTask (~2308/2375/2451) now key on quotaFailureInFlight alone instead of also requiring profileChains.has(id), since applyProfileChain(sessionId, undefined) clears the chain before switchProfile starts for that one switch kind. Added 4 tests to profile-set-rpc.test.ts (11 total, all green); confirmed (a),(b),(c) fail against pre-fix code via a temporary `git apply -R` of the fix patch (error messages captured), then restored the fix. Verified: tsc --noEmit clean; profile-set-rpc.test.ts + provider-fallback-rpc.test.ts + provider-fallback.test.ts = 56/56 green (the 45 quota-path tests unchanged); full daemon suite 1014 passed/5 skipped/0 failed. profiles.set params/result/error codes unchanged. Did not check ACs or change task status.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / extension-brief] Implemented AC1 host side and AC8. chat-panel.ts pushes a profiles message (postProfiles) alongside postModels on subscribe and on every routeSessionUpdate. New composer-profiles.ts builds the rows: unprofiled plus agent-eligible profiles ordered primary-first, each with a live-model detail via protocol entryForId, canonicalFor and modelIdFor, and an unavailableReason from the same credential check the creation picker uses (credentialStatusForProfile, now exported). setProfile handling resolves the pick via a new SessionProfileAccess.setProfile (cwd-scoped resolveProfilePreferences, resolveLaunchEnvironment, resolveProfileCredential), calls profiles.set, persists or clears SessionProfiles only on success (persistProfile), and on any refusal, resolution-level or daemon SessionNotIdle, re-fetches the session via sessions.list and reposts profiles with its unchanged currentProfileId. Deliberately did not resolve profileFallbacks: sessions.create does not populate them either, per session-profile-selection.md, tracked separately under TASK-31, so profiles.set is called with only sessionId, profile and profileSecret. Tests: composer-profiles.test.ts, 9 tests, and chat-panel-profile-switch.test.ts, 5 tests, all passing; confirmed 3 of the 5 switch tests fail when the persistProfile call is removed. Full suite: pnpm --filter vsagent test passes 36 files and 424 tests; pnpm --filter vsagent run build is clean. Branch worktree-agent-acb6799fc8c81cf32, commits 4c85ec8 and 69b5e4f, rebased onto main at 3179ce5 first since main had already merged the daemon profiles.set and webview picker halves of this task.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 / review-fix-brief] Fixed defect 1 (confirmed): composer preview (modelDetailFor) and the daemon's actual switch (translateLiveModel) computed the landing model with different priority orders (extension matched by id before canonical; daemon translated by canonical first). Moved the logic into one exported translateLiveModel(from, to, liveModel, fallback) in packages/protocol/src/providers.ts, keeping the daemon's order/semantics; both server.ts setProfile and composer-profiles.ts modelDetailFor now call it. Added protocol tests for every branch, including a coincidental-id-match case (target catalog entry whose id equals the live id but whose canonical differs from the from-profile's canonical) that must resolve via canonical translation, not the id match. Added an extension test for the same case and proved it fails against the pre-fix modelDetailFor ("Coincidental Match" instead of "Real Translation") before restoring the fix. Committed as 5b61e7a on branch worktree-agent-a4617ad1ff1e36981 (this worktree; not yet merged to main).

Investigated defect 2 (suspected) and could not reproduce it; verdict: cannot happen, no code changed. Evidence: chat-panel.ts setProfile (~861-869) awaits ensureResumed(sessionId) fully before calling sessionProfiles.setProfile/profiles.set -- strictly sequential, no concurrency. ensureResumed (chat-panel.ts:906-910) awaits the sessions.resume RPC and only adds to this.resumed after it resolves. The daemon's resume() (server.ts:3372-3436) awaits this.attach() before returning {ok:true}, and attach() (server.ts ~4146-4148) awaits runner.start() before returning -- so the RPC response the extension is waiting on is not sent until the runner's status has fully settled. ClaudeSdkRunner.start() (runners/claude-sdk.ts:263-307) has no await in its body and calls setStatus('idle') (line 306) synchronously, so a Claude runner is already idle by the time start() resolves. CodexRunner.start() (runners/codex.ts:168-240) sets idle directly for a fresh thread (line 237) or resumedThreadStatus(result) ?? 'idle' for a resumed one (line 240), which reads the real thread's own reported status (codex.ts:75-82: idle/running/needs-input from the server's thread.status); a genuine non-idle result reflects the thread truly being mid-turn, so profiles.set correctly refusing with SessionNotIdle in that case is intended, not a race. One unrelated observation for the record: resume() (server.ts:3436) unconditionally broadcasts status 'idle' to subscribers after attach(), regardless of the runner's true settled status -- a cosmetic mismatch for other UI surfaces (e.g. the session list) if a resumed Codex thread is genuinely non-idle, but it does not affect the setProfile call path since that reads the runner's live status via a fresh RPC, not the cached broadcast. Left unfixed since it is outside this brief's scope and not what was asked to verify.

Verification: pnpm -r build clean; workspace pnpm -r test: 2700 tests passed, 5 skipped, 0 failures (protocol 56, session-view 73, transcript 213, webview 903, daemon 1030/5 skipped, extension 425). Daemon quota-fallback tests (profile-set-rpc, provider-fallback-rpc, provider-fallback) pass unchanged.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Integrated on main through the review-fix merge. Workspace: pnpm -r build exit 0; pnpm -r test protocol 56, session-view 73, transcript 213, webview 903, daemon 1030 (5 skipped), extension 431, 0 failures. Two adversarial reviews; all confirmed defects fixed with pre-fix-failing tests. Updated _memory/knowledgeBase/designs/session-profile-selection.md (live switch now implemented, deviations) and systemArchitecture.md (provider profiles paragraph). Open: AC6 end to end (extension passes no profileFallbacks; blocked on TASK-31 fallback resolution, awaiting user decision); no manual check in a running VS Code yet. Incidental finding: daemon resume() broadcasts idle after attach regardless of the runner settled status (server.ts ~3436), which can show a busy resumed Codex thread as idle; not fixed.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] User decision: AC6 end to end waits for TASK-31 fallback resolution; not widening this task.

[c8ace180-6846-4cd7-a0b8-fdae01380553] Provider picker enabled for done and error sessions (b045d0f, merged 623eabf): disabled only while running or needs-input, and for unknown (possible external CLI owner, TASK-96.6). composer-toolbar tests cover each status; orchestrator reran the file on main (42 passed). Design session-profile-selection.md updated (2e6385e).

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: confirmed 21b973c, bae9b64 and 623eabf on main. ACs 1-5 and 7-10 ticked against tests: composer-toolbar (picker rows, disabled states), daemon profile-set-rpc (switch, history, running/quota-in-flight refusal, model choice, clear chain, no secret on disk), chat-panel-profile-switch (mapping persisted or cleared). AC6 left unticked: chain after a switch needs the extension to send profileFallbacks (TASK-142); daemon chain logic is tested. No manual VS Code check recorded. The resume-broadcasts-idle finding is already tracked as TASK-92. Closed by owner decision.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 02:20
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05
starting: delegating TASK-31.7 in three briefs (daemon+protocol, webview picker, extension wiring); cross-agent switching split out to TASK-31.8
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Composer toolbar profile picker with a profiles.set RPC that stops and reattaches the runner under the new profile, keeping the conversation; shared switch path extracted from the quota fallback; user-initiated history entries; model kept by canonical equivalent else target primary; unprofiled row clears the chain; extension persists the session-to-profile mapping; picker enabled for done and error sessions. Merged through 623eabf after two adversarial reviews; workspace 2700 tests passed, 0 failures. AC6 (fallback chain after a switch, end to end) is not met and waits on TASK-142.
<!-- SECTION:FINAL_SUMMARY:END -->
