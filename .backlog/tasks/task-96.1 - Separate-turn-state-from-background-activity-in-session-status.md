---
id: TASK-96.1
title: Separate turn state from background activity in session status
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
updated_date: '2026-09-29 04:45'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 198152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.2: a session's foreground turn state is tracked separately from its running background tasks. Send, queue and interrupt and send key off turn state; the sidebar and header show both. Today the Claude runner status getter reports running whenever the task tracker has running tasks, which blocks interrupt and send (TASK-93).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Protocol exposes turn state and background activity separately for Claude and Codex sessions
- [ ] #2 Composer controls use turn state; a session idle with background tasks accepts a send immediately
- [ ] #3 Sidebar and header show background activity distinctly from a running turn
- [ ] #4 Tests cover idle-with-background-tasks for send, queue and interrupt and send
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Preserve tracked Claude tasks across normal parent-turn completion; settle only on authoritative task completion or driver shutdown.
2. Publish aggregate runner activity without changing foreground turn event semantics.
3. Add regressions covering quiet background tasks and session notifications, review in an isolated worktree, run build and workspace tests, then merge.
4. Reconcile architecture and lifecycle design; keep broader TASK-96.1 protocol/UI criteria open.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[01a0eb61-83b0-7c93-a12a-c468707a1f46] Confirmed two daemon defects relevant to the observed inactive-then-running session. ClaudeSdkRunner result handler (claude-sdk.ts:549) unconditionally calls TaskTracker.settleRunning(), marking ALL tracked work stopped even when background children remain alive. TaskTracker.onProgress revives swept tasks, producing running -> stopped -> running without a completion event. Reproduced directly with Node transform-types importing the real tracker; existing tasks.test.ts tests at 353 and 364 explicitly assert this behavior. Same sweep is present in the installed vsagent-0.3.5 daemon bundle. Separately, setStatus emits raw turn status; server onStatus passes mapRunnerStatus(status) to broadcastSessionStatus, and decorate statusOverride takes precedence over runner.status, bypassing background activity elevation even if the sweep is corrected. Observed session 56b5051a-4d3f-495e-b3eb-de5891ba86e0 had live test shells and Claudio descendants during the reported gap; its later transcript says it is waiting for a still-running agent. Exact historical SDK event sequence was not captured, so incident attribution is strongly supported but not event-log proven. Narrow Vitest attempt was blocked by pnpm automatic install/non-TTY modules-purge refusal; direct tracker reproduction succeeded. No code or architecture changes made. Remaining implementation: preserve background task liveness until authoritative completion, ensure published session status matches aggregate runner status while retaining independent turn state, and replace tests encoding premature settlement. Background Bash task_started emission remains independently unresolved under TASK-96.7.

[01a0eb61-83b0-7c93-a12a-c468707a1f46] Implemented and merged background-status bugfix increment as 65c1f44, preserving ancestry from implementation commits 244ada2, 6a401ba and baa770d. Implementation agent: /root/background_status_fix (Codex GPT-5.6-Terra); adversarial reviewer: /root/background_status_review (same executor/model). Parent-turn results now settle only explicitly foreground tasks; background and unknown tasks remain tracked, early registration metadata is bounded, and authoritative terminal events prevent revival. Session publication re-reads current attached-runner status after asynchronous lookup, preserving internal raw turn events. Updated the activity-RPC fixture to make running and permission-blocked states separately observable. Orchestrator verified integrated build and 52 focused regressions; final integrated workspace suite is running. Earlier full run failed only because this fixture expected an already-superseded transient running state. The prior run during worktree formatting restoration loaded mixed source revisions and was discarded. Broader public protocol/UI split and independent background_tasks_changed snapshot reconciliation remain unimplemented; no acceptance criteria for that broader scope are claimed.

[01a0eb61-83b0-7c93-a12a-c468707a1f46] Verified increment complete: orchestrator reran pnpm -r build and pnpm -r test on integrated main (65c1f44), both passed. Suite: 214 passing files, 2808 passing tests, 5 skipped; daemon 1099 passed, extension 441, webview 916, transcript 213, session-view 75, protocol 64. Focused regression set: 52 passed. Test-only PATH shadowed Claude with an inert executable so startup model discovery could not fire real user hooks. Reconciled _memory/basicTruths/systemArchitecture.md and _memory/knowledgeBase/designs/agent-lifecycle.md with shipped task settlement and aggregate publication behavior; documented the existing unconsumed background-membership snapshot limitation. Feature worktree and merged local branch removed. Returning this broader task to To Do and releasing assignment: public protocol/UI separation still remains; this background-status bugfix increment is finished. The installed extension/running daemon was not replaced or restarted.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-29 04:21
---
executor: codex
session: 01a0eb61-83b0-7c93-a12a-c468707a1f46
investigation: traced transient idle status during live Claude background work; no implementation changes or ownership takeover.
---

created: 2026-09-29 04:22
---
executor: codex
session: 01a0eb61-83b0-7c93-a12a-c468707a1f46
starting: fix premature background-task settlement and raw-idle publication as a verified increment; broader protocol/UI lifecycle work remains separate.
---

created: 2026-09-29 04:45
---
executor: codex
session: 01a0eb61-83b0-7c93-a12a-c468707a1f46
finished increment: background task status preservation and consistent status publication merged and verified. Broader protocol/UI lifecycle work remains queued; no active implementation left in this session.
---
<!-- COMMENTS:END -->
