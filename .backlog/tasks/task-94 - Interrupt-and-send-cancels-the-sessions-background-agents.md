---
id: TASK-94
title: Interrupt and send cancels the session's background agents
status: Done
assignee:
  - '@claude'
created_date: '2026-09-27 05:37'
updated_date: '2026-11-21 09:36'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
type: bug
ordinal: 196152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Using Interrupt and send in the composer on a Claude session that had background subagents running (Agent tool with run_in_background) killed those agents: the parent later received 'Agent ... was stopped by the user and won't be resumed' although the user only intended to interrupt the current turn. Observed 2026-09-27 on session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 while a TASK-93 investigation agent was running. Unknown whether the cancellation comes from vsagent's interrupt path (ClaudeSdkRunner interrupt / sessions.interruptAndSend in packages/daemon) or from the Claude SDK's own interrupt semantics; the terminal CLI's Escape interrupts the turn without stopping background agents, which is the expected behavior.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Root cause identified and recorded: vsagent interrupt path versus SDK interrupt semantics
- [x] #2 Interrupting the current turn (plain interrupt and interrupt and send) leaves running background agents alive and their completions still delivered
- [x] #3 A test or recorded manual reproduction shows background agents surviving an interrupt
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Part of TASK-96 (agent lifecycle model). Cause confirmed from SDK docs: vsagent does not declare perTaskStopAffordance, so Query.interrupt kills background tasks (design section 4.1, 5.1). Decision 6.1: declare it so interrupt stops only the turn.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] (subagent task-94-implementer) Root cause: ClaudeSdkRunner never declared perTaskStopAffordance in Options, so the SDK's Query.interrupt() failed closed and killed background tasks/subagents on both interrupt() and stop(). Change: declared PER_TASK_STOP_AFFORDANCE=true (packages/daemon/src/runners/claude-sdk.ts, new const above PERMISSION_TIMEOUT_MS, wired into sdkOptions in start()) so interrupt() now only aborts the current turn. Updated stop() to explicitly call queryHandle.stopTask(taskId) for every task the tracker still marks running, before closing input/calling interrupt() -- ending the session must still kill background tasks (the documented fallback), and interrupt() alone no longer does that. Tests: added packages/daemon/test/claude-sdk-lifecycle.test.ts (2 tests) asserting the SDK query() call receives perTaskStopAffordance:true, and that stop() calls stopTask for a tracked running task. Ran full daemon suite: 1063 passed, 5 skipped, 0 failed. Remaining/out of scope: no 'Stop all tasks' UI/RPC added (that is TASK-96.2 per decision 6.1 option B); TASK-93's interruptAndSend waiting logic untouched. Proposed memory edits (not applied, for orchestrator to commit on main): in _memory/knowledgeBase/designs/agent-lifecycle.md section 4.1, the sentence 'vsagent does not set it (claude-sdk.ts:260-275).' is now stale -- vsagent declares it. Section 5.1 TASK-94 should note the fix is implemented: perTaskStopAffordance is now declared, and stop() explicitly stops tracked running tasks rather than relying on interrupt() to do so. Decision 6.1's 'add a Stop all tasks action beside per-task stop' remains open work for TASK-96.2. systemArchitecture.md line 31 (Runner abstraction) could gain a clause noting interrupt() now spares background tasks and stop() stops them explicitly, but no functional description there is currently wrong, so this is optional.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] (subagent task-94-implementer, follow-up review fix) Defect found in review: Query.stopTask has no timeout/AbortSignal, so a wedged or already-exited CLI could hang the sequential stopTask loop in stop() forever, blocking input.close()/interrupt() from ever running. Fix in packages/daemon/src/runners/claude-sdk.ts: stopTask calls for all running tasks now go out concurrently via Promise.allSettled, raced against a new named constant STOP_TASKS_TIMEOUT_MS=2000 (a couple seconds: past a healthy control-request round trip, short enough not to stall the unbounded callers at server.ts stop() sites -- worktree removal and daemon close). The timer is cleared in a finally block. After the race, taskTracker.reset()/onTasksChanged([])/input.close()/interrupt() always run regardless of whether stops confirmed. Corrected the interrupt() catch comment to describe what it actually covers (query already ended -- process exited or turn already settled). Tests added to packages/daemon/test/claude-sdk-lifecycle.test.ts: two running tasks both get stopTask; stopTask is issued before interrupt (ordering); stopTask that never resolves still lets stop() complete within the bound (vi.useFakeTimers + vi.advanceTimersByTimeAsync) and interrupt still fires. All 5 tests in that file pass; full daemon suite passes (see final report). Open item for lifecycle follow-ups: background work the task tracker never saw (a task_started notification not yet received when stop() runs) is neither interrupted nor explicitly stopped here -- whether CLI process exit alone kills it is unverified.

[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Merged to main (b3fb796 declare perTaskStopAffordance; 1e82d18 bounded concurrent stopTask in stop()). Adversarial Sonnet review found the unbounded sequential stopTask hang, fixed in 1e82d18. Orchestrator reran daemon suite on the branch and on merged main. Memory: agent-lifecycle.md sections 3 table, 4.1, 5.1, 6.1 status and systemArchitecture.md runner paragraph updated. AC #2 awaits a live check in VS Code: start a background agent, interrupt, confirm it survives and its completion is delivered.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: confirmed b3fb796 and 1e82d18 on main. Owner confirmed a background agent survives an interrupt and its completion is delivered; AC2 ticked. Docs: agent-lifecycle.md and systemArchitecture.md updated at merge.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-27 22:45
---
executor: claude
session: f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05 (subagent task-94-implementer)
starting: implementing perTaskStopAffordance in claude-sdk.ts runner, checking stop(), adding daemon test
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
ClaudeSdkRunner declares perTaskStopAffordance so interrupt and interrupt-and-send stop only the current turn and background agents survive; stop() explicitly stops running tasks concurrently with a 2s bound (STOP_TASKS_TIMEOUT_MS). Merged as b3fb796 and 1e82d18 after an adversarial review fix; daemon suite green on merged main. Live behavior confirmed by the owner.
<!-- SECTION:FINAL_SUMMARY:END -->
