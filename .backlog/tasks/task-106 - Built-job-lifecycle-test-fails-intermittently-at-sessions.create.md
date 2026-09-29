---
id: TASK-106
title: Built job lifecycle test fails intermittently at sessions.create
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-29 03:56'
updated_date: '2026-09-29 21:59'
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
[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Step 1 done and committed (3734016): added expectResult() helper in built-job-lifecycle.test.ts, used at the 3 sessions.create call sites (lines ~127/165/200), so a JSON-RPC error response now throws with method name, error.message, and error.code instead of an opaque Cannot-read-properties-of-undefined on .result.session. Confirmed the file still passes normally after the change (5/5).

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Repro attempts under CPU contention (12x 'yes > /dev/null' plus, in later batches, 1-2 concurrent full 'pnpm --filter @vsagent/daemon test' runs alongside a loop of the single file): batch A 20/20 passed; batch B 20/20 passed; batch C 25 runs, 1 failure (run 21); batch D (heavier, 2 concurrent full suites) 2/2 runs failed immediately (interrupted mid-batch on budget, see below). Total roughly 67 contended single-file runs, 3 failures, 0 of them reproducing the CI signature.

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] None of the failures reproduced the CI signature (an immediate error response to sessions.create, decoded as TypeError on .result.session). Instead, under contention the failures were: 'jobs.spawn timeout' (the fixture's own 4s client-side RPC timeout in call()), 'built daemon did not start' (daemon.json never appeared), 'AggregateError: fixture cleanup failed', and one 'actual value must be number or bigint, received undefined' (a downstream consequence of an earlier jobs.spawn timeout leaving job.process undefined). These are generic slow-daemon/slow-fixture-startup timeouts, not a JSON-RPC error path — expectResult() never fired in any of the ~67 runs (grepped all run logs for 'sessions.create'/'expectResult', no matches), so the actual sessions.create error message from the v0.4.0 CI run is still not directly observed. Stopped at coordinator's request, well past the 40-call budget, without attempting a fix. No root-cause change made to daemon or fixture source; only the test-file error-surfacing helper (already committed) is in. Documentation: systemArchitecture.md not reviewed for update since no behavioral/architectural change landed, only a test diagnostic helper; a design update is not applicable for the same reason. Next agent should either raise the fixture's call() timeout or add heavier/longer contention (more parallel full-suite runs, longer duration) to try to catch the exact sessions.create error, and should treat 'jobs.spawn timeout'/'built daemon did not start' as a related but distinct flake worth its own investigation if it recurs in CI.

[56b5051a-4d3f-495e-b3eb-de5891ba86e0] Orchestrator: reviewed and merged the expectResult() helper (AC3) into main; file passes 5/5 locally. AC1/AC2 open: CI signature not reproduced in ~67 contended runs. Next CI occurrence will print the sessions.create error message. Separate flake family seen under heavy contention (jobs.spawn 4s fixture timeout, daemon startup poll) not addressed here. No architecture/design update needed (test-only change).

[58e6712c-91c9-4006-b418-4353e97cb03d] Release v0.4.1 run 36627658998 failed on both attempts in built-job-lifecycle.test.ts; expectResult() surfaced the error: 'sessions.create returned an error: runner start failed: Error: Codex RPC -32603: Error: timed out acquiring fake Codex fixture lock'. Attempt 1: 1 test ('delivers empty, already-sampled, and stopped...'); attempt 2: that test plus 'keeps a supervisor-owned ticking job alive across a built daemon restart'. Source: packages/daemon/test/fixtures/fake-codex-app-server.mjs acquireLock() (mkdir lock, 100 x 10ms = ~1s budget, no stale-owner detection). Hypotheses: (a) handle() writes the JSON-RPC response while still holding the lock, so a daemon that kills a short-lived child right after reading its response can leave .threads.lock behind permanently; (b) plain contention beyond the 1s budget on CI. AC1 met by this observation.

[58e6712c-91c9-4006-b418-4353e97cb03d] Orchestrator review: rejected the pid-based stale-lock breaking from a495a4c (two waiters can both judge the lock stale and one deletes the other's live lock; the 30ms missing-owner grace can break a live lock under CI load). Replaced in 5fb1ba8 with a SIGTERM listener in the fixture: the daemon stops children only with SIGTERM (codex-app-server.ts:157), and a listener runs on the event loop after the synchronous locked section releases. Reply queue (flush after release) kept. Evidence: direct stress of request-then-SIGTERM, old fixture leaked .threads.lock in 96/100 runs, new fixture 0/100. built-job-lifecycle + fake-codex-app-server tests 6/6 runs passed (7/7 tests each). Merged to main as e4ae388; full pnpm -r test green (daemon 1102 passed, 5 skipped). AC4 (20 contended runs) not re-run; the separate restart-test flake under heavy load reported by the worker remains open. No architecture/design update: test fixture only.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 03:57
---
executor: claude (subagent); session: 56b5051a-4d3f-495e-b3eb-de5891ba86e0; starting: diagnose sessions.create error in built-job-lifecycle test
---
<!-- COMMENTS:END -->
