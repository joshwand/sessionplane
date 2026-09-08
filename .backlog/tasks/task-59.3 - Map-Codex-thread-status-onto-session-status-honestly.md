---
id: TASK-59.3
title: Map Codex thread status onto session status honestly
status: Pending Review
assignee:
  - '@claude'
created_date: '2026-09-05 05:57'
updated_date: '2026-09-05 06:04'
labels: []
dependencies: []
parent_task_id: TASK-59
ordinal: 73000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
packages/daemon/src/codex-catalog.ts lines 34-40 map the app-server ThreadStatus onto Session.status: active becomes running, idle becomes done, systemError becomes error, notLoaded becomes unknown, and anything else becomes done. Two of those are wrong for a reader. notLoaded only means the app-server does not hold the thread in memory, which is true of every thread in a catalog listing that is not being driven, so the entire Codex history renders as unknown; a thread on disk with no live process is what done already means for Claude. And the active case drops ThreadActiveFlag (waitingOnApproval, waitingOnUserInput), so a Codex session blocked on the user draws the running spinner instead of the needs-you mark. See packages/daemon/src/generated/codex/v2/ThreadStatus.ts and ThreadActiveFlag.ts for the source vocabulary.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 A Codex thread the app-server reports as notLoaded renders with the same status a cold Claude session with no live process renders with
- [x] #2 A Codex thread whose active flags say it is waiting on approval or on user input renders as needs-input, not running
- [x] #3 A Codex thread that is active with no waiting flag still renders as running
- [x] #4 Unit tests in packages/daemon cover each ThreadStatus case including both active flags
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1) In packages/daemon/src/codex-catalog.ts, rewrite sessionStatus() to read activeFlags on active and split notLoaded/idle/systemError into done/idle/error respectively; add threadLiveness() derived from the same status instead of the hardcoded liveness: 'cold'. 2) Extend packages/daemon/test/codex-catalog.test.ts with one case per ThreadStatus variant (notLoaded, idle, systemError, active with each flag, active with none, unrecognised) asserting both status and liveness. 3) Verify with the single test file, then the daemon suite, then the full workspace build+test.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[786630eb-ad36-44e8-8b27-43b47376cfad] Implemented in packages/daemon/src/codex-catalog.ts (commit 708563d on worktree-agent-a20322c04d0bc5002, not yet merged to main). Mapping left in place:
  notLoaded -> status done, liveness cold (matches Claude's cold/done; thread/list and thread/read query the app-server live, so notLoaded just means this particular call found the thread unloaded -- the ordinary state of every catalog thread not being actively driven)
  idle -> status idle, liveness observed (the app-server DOES hold this thread live in memory, ready to continue -- matches our own idle: 'live process waiting for a prompt'. This is the deliberate call on the idle question the brief asked about: previously idle collapsed into done alongside notLoaded, which erased the one distinction the two Codex cases actually carry -- whether the app-server currently holds the thread. Now that notLoaded has its own honest mapping, idle gets its own too rather than staying merged with it.)
  systemError -> status error, liveness cold
  active with any activeFlags (waitingOnApproval or waitingOnUserInput) -> status needs-input, liveness observed
  active with no flags -> status running, liveness observed
  unrecognised/missing status -> status done, liveness cold (unchanged fallback; tolerant, does not throw)
Also fixed liveness: codexThreadToSession previously hardcoded liveness: 'cold' unconditionally. Since active/idle threads are live in the app-server (an external process we did not spawn via our own runner), liveness is now 'observed' for those two cases and 'cold' for notLoaded/systemError/unrecognised, derived by a new threadLiveness() helper from the same status value.
Tests: extended packages/daemon/test/codex-catalog.test.ts with one case per ThreadStatus variant plus both activeFlags and an unrecognised value (14 tests total in that file, up from 7), asserting both status and liveness.
Verified: pnpm --filter @vsagent/daemon exec vitest run test/codex-catalog.test.ts -> 14 passed. pnpm --filter @vsagent/daemon test (after pnpm -r build, needed first because workspace dist wasn't built) -> 602 passed, 4 skipped, 0 failed. pnpm -r test (full workspace) -> all packages passed, 0 failures (webview 799 passed, extension 308 passed, daemon 602 passed, others green).
Not merged to main; left as a commit on the worktree branch worktree-agent-a20322c04d0bc5002 for the orchestrator to review and merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-05 05:59
---
session: 786630eb-ad36-44e8-8b27-43b47376cfad
starting: correcting the Codex ThreadStatus mapping (notLoaded->done, active flags->needs-input)
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Rewrote sessionStatus()/added threadLiveness() in packages/daemon/src/codex-catalog.ts: notLoaded->done/cold (matches cold Claude sessions instead of unknown), idle->idle/observed (app-server holds it live, distinct from notLoaded now that notLoaded is no longer a catch-all), active reads activeFlags so waitingOnApproval/waitingOnUserInput ->needs-input/observed and no-flag active->running/observed, systemError->error/cold, unrecognised stays done/cold without throwing. Extended packages/daemon/test/codex-catalog.test.ts with one case per variant (14 tests, up from 7). Verified: single-file vitest run (14 passed), full daemon suite after pnpm -r build (602 passed/4 skipped/0 failed), full workspace pnpm -r test (0 failures across all packages). Left as commit 708563d on branch worktree-agent-a20322c04d0bc5002, not merged to main.
<!-- SECTION:FINAL_SUMMARY:END -->
