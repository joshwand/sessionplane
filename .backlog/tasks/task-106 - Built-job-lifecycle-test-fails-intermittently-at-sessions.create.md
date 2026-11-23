---
id: TASK-106
title: Built job lifecycle test fails intermittently at sessions.create
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-29 03:56'
updated_date: '2026-10-04 06:02'
labels:
  - test
  - daemon
  - flaky
dependencies: []
priority: high
type: bug
ordinal: 213152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Release v0.4.0 (run 36518385062, attempt 1) failed in packages/daemon/test/built-job-lifecycle.test.ts. Two tests threw "TypeError: Cannot read properties of undefined (reading 'session')" at lines 120 and 193: `created.result.session.sessionId` after `first.call('sessions.create', { provider: 'codex', ... })`. The fixture call() resolves with the JSON-RPC response, so the daemon returned an error response rather than timing out; the test discards the error, so the cause is not visible in CI logs. Passed in v0.3.5 release and locally.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The actual sessions.create error in the failing case is identified and recorded
- [x] #2 Root cause fixed in the daemon or the fixture (not a retry or longer timeout that masks it)
- [x] #3 Test helpers surface the RPC error message when a call returns an error instead of a result
- [ ] #4 Test file passes repeatedly under CPU contention (e.g. 20 runs alongside the full daemon suite)
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Step 1 done and committed (2bb7b4f): added expectResult() helper in built-job-lifecycle.test.ts, used at the 3 sessions.create call sites (lines ~127/165/200), so a JSON-RPC error response now throws with method name, error.message, and error.code instead of an opaque Cannot-read-properties-of-undefined on .result.session. Confirmed the file still passes normally after the change (5/5).

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Repro attempts under CPU contention (12x 'yes > /dev/null' plus, in later batches, 1-2 concurrent full 'pnpm --filter @vsagent/daemon test' runs alongside a loop of the single file): batch A 20/20 passed; batch B 20/20 passed; batch C 25 runs, 1 failure (run 21); batch D (heavier, 2 concurrent full suites) 2/2 runs failed immediately (interrupted mid-batch on budget, see below). Total roughly 67 contended single-file runs, 3 failures, 0 of them reproducing the CI signature.

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] None of the failures reproduced the CI signature (an immediate error response to sessions.create, decoded as TypeError on .result.session). Instead, under contention the failures were: 'jobs.spawn timeout' (the fixture's own 4s client-side RPC timeout in call()), 'built daemon did not start' (daemon.json never appeared), 'AggregateError: fixture cleanup failed', and one 'actual value must be number or bigint, received undefined' (a downstream consequence of an earlier jobs.spawn timeout leaving job.process undefined). These are generic slow-daemon/slow-fixture-startup timeouts, not a JSON-RPC error path — expectResult() never fired in any of the ~67 runs (grepped all run logs for 'sessions.create'/'expectResult', no matches), so the actual sessions.create error message from the v0.4.0 CI run is still not directly observed. Stopped at coordinator's request, well past the 40-call budget, without attempting a fix. No root-cause change made to daemon or fixture source; only the test-file error-surfacing helper (already committed) is in. Documentation: systemArchitecture.md not reviewed for update since no behavioral/architectural change landed, only a test diagnostic helper; a design update is not applicable for the same reason. Next agent should either raise the fixture's call() timeout or add heavier/longer contention (more parallel full-suite runs, longer duration) to try to catch the exact sessions.create error, and should treat 'jobs.spawn timeout'/'built daemon did not start' as a related but distinct flake worth its own investigation if it recurs in CI.

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Orchestrator: reviewed and merged the expectResult() helper (AC3) into main; file passes 5/5 locally. AC1/AC2 open: CI signature not reproduced in ~67 contended runs. Next CI occurrence will print the sessions.create error message. Separate flake family seen under heavy contention (jobs.spawn 4s fixture timeout, daemon startup poll) not addressed here. No architecture/design update needed (test-only change).

[58e6712c-91c9-4006-b418-4353e97cb03d] Release v0.4.1 run 36627658998 failed on both attempts in built-job-lifecycle.test.ts; expectResult() surfaced the error: 'sessions.create returned an error: runner start failed: Error: Codex RPC -32603: Error: timed out acquiring fake Codex fixture lock'. Attempt 1: 1 test ('delivers empty, already-sampled, and stopped...'); attempt 2: that test plus 'keeps a supervisor-owned ticking job alive across a built daemon restart'. Source: packages/daemon/test/fixtures/fake-codex-app-server.mjs acquireLock() (mkdir lock, 100 x 10ms = ~1s budget, no stale-owner detection). Hypotheses: (a) handle() writes the JSON-RPC response while still holding the lock, so a daemon that kills a short-lived child right after reading its response can leave .threads.lock behind permanently; (b) plain contention beyond the 1s budget on CI. AC1 met by this observation.

[58e6712c-91c9-4006-b418-4353e97cb03d] Orchestrator review: rejected the pid-based stale-lock breaking from 02df28e (two waiters can both judge the lock stale and one deletes the other's live lock; the 30ms missing-owner grace can break a live lock under CI load). Replaced in 6df5bb9 with a SIGTERM listener in the fixture: the daemon stops children only with SIGTERM (codex-app-server.ts:157), and a listener runs on the event loop after the synchronous locked section releases. Reply queue (flush after release) kept. Evidence: direct stress of request-then-SIGTERM, old fixture leaked .threads.lock in 96/100 runs, new fixture 0/100. built-job-lifecycle + fake-codex-app-server tests 6/6 runs passed (7/7 tests each). Merged to main as 939b29d; full pnpm -r test green (daemon 1102 passed, 5 skipped). AC4 (20 contended runs) not re-run; the separate restart-test flake under heavy load reported by the worker remains open. No architecture/design update: test fixture only.

Worker notes recovered from its worktree (written there, not committed):
[58e6712c-91c9-4006-b418-4353e97cb03d/claude] Fixed the fixture root cause for the v0.4.1 CI signature. Confirmed hypothesis (a): packages/daemon/src/runners/codex-app-server.ts close() (line ~157) sends SIGTERM to the app-server child immediately, with no grace period; called from codex-pool.ts closeAll() and codex.ts stop paths. SIGTERM default action kills the process immediately without running its finally block, so a child killed between acquireLock() mkdirSync and handle() finally-time releaseLock() in fake-codex-app-server.mjs leaves .threads.lock behind forever, matching the timed-out-acquiring-lock error seen in run 36627658998.

Fix (fixture only, packages/daemon/test/fixtures/fake-codex-app-server.mjs): (1) queue outgoing JSON-RPC messages produced while the lock is held and flush after releaseLock(), in both handle() and processCompletionSignals(), shrinking the critical section; (2) record the lock holder pid in a file inside .threads.lock and break the lock once that pid is dead (process.kill(pid,0) ESRCH), with a grace period before treating a missing owner file as stale, handling the mkdir-then-write-pid race; (3) rmdirSync(path,{recursive:true}) is removed on Node 25, switched lock removal to rmSync. Kept LOCK_ACQUIRE_ATTEMPTS/LOCK_ACQUIRE_INTERVAL_MS as named constants, unchanged (100 x 10ms); no timeout increase needed since (1) and (2) address the actual cause.

Verification: built-job-lifecycle.test.ts and fake-codex-app-server.test.ts are the only two consumers of this fixture (git grep fake-codex-app-server). Ran built-job-lifecycle.test.ts 14 times total (1 solo run, a 10-run loop, and 3 more after cleanup): 0/14 showed the fixture-lock timeout. 7/14 failed on a different, pre-existing flake in the supervisor-owned-ticking-job-across-restart case (stale status or cursor mismatches, 10s hook timeouts) while host load average was about 20-25 on a 12-core box, partly from 4 orphaned dist/daemon.js processes this same test loop had left behind after earlier timed-out hooks; after killing those orphans, 3/3 further runs passed cleanly, and a combined run of both fixture-consumer test files together also passed 7/7 tests. That restart-test flake never showed the lock-timeout signature in any of the 14 logs, so it is a separate issue matching the flake family already noted here under heavy contention; it is not addressed by this fix and left open.

Committed on branch worktree-agent-a654313deb3a1c5a2, commit 02df28e (not merged to main; worktree at .claude/worktrees/agent-a654313deb3a1c5a2). AC1 (root cause identified) and AC2 (fixed in the fixture) are now met for the lock-timeout signature. AC4 (repeated passes under contention) is not fully met because of the separate restart-test flake above; next agent should decide whether to fold that into this task or split it out, then merge this branch to main. Documentation: no update to systemArchitecture.md or designs, this is a test-fixture-only change with no daemon behavior, ownership, or interface change; the daemon own SIGTERM-on-close behavior is unchanged and was only read for diagnosis.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 03:57
---
executor: claude (subagent); session: 56b5051a-4d3f-495e-b3eb-de5891ba86e0; starting: diagnose sessions.create error in built-job-lifecycle test
---

created: 2026-10-04 06:02
---
[150b4a83-b3d8-4a9e-8c1e-d8fced127537] Seen again on main b0bac00 (TASK-107 merge, no daemon/protocol diff vs e9c9ba2): 'keeps a supervisor-owned ticking job alive across a built daemon restart' failed with AssertionError: expected 'running' to be 'idle'. 1 of 3 runs failed; a different assertion from the sessions.create failure in the title.
---
<!-- COMMENTS:END -->
