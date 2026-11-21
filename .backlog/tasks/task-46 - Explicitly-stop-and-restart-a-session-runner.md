---
id: TASK-46
title: Explicitly stop and restart a session runner
status: To Do
assignee: []
created_date: '2026-08-31 07:04'
updated_date: '2026-11-21 22:52'
labels:
  - lifecycle
dependencies:
  - TASK-9.1
  - TASK-9.2
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
ordinal: 66000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
A session's runner process can only be stopped or replaced by something going wrong: a quota fallback, a worktree teardown, or a crash. A user who wants a clean process has no way to ask for one, and there is no way to pick up a changed MCP server configuration at all, because the Claude and Codex CLIs read MCP config at process launch and expose no in-process reload. Restarting the runner is the reload mechanism, which makes stop/restart and MCP reload one feature rather than two.

Add explicit stop and restart actions for a session, keeping the conversation and reattaching to the same session id. The daemon already performs the whole sequence inside handleQuotaFailure in packages/daemon/src/server.ts:2876 - in-flight guard, runnerEpoch bump, stop, attach, replay of the buffered turn - but it is fused to the quota path and to a profile change. Extracting that into a shared helper is the bulk of the daemon work, and is the same refactor TASK-31.7 lists as its own AC #9; whichever task runs first should do the extraction and the other should build on it.

The existing RPC surface has sessions.interrupt and sessions.stopTask, which act on the turn and on a task respectively. Neither touches the process, so this needs new verbs.

Two design questions to settle with Alex before implementing: how a user-stopped session renders, given SessionStatus in packages/protocol/src/types.ts:14 has 'done' meaning no live process and conversation ended normally, which does not distinguish a deliberate stop from a finished one; and how a stopped session is resumed, whether that reuses the existing sessions.resume path or needs its own. Ownership and process-death signalling overlap TASK-9, which owns the lifetime model - settle the model there rather than re-deciding it here.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 The shared stop-and-reattach path is extracted from handleQuotaFailure with the existing quota fallback tests passing unchanged
- [ ] #2 A restart stops the runner and reattaches it to the same session id, keeping the conversation and the current model and permission mode
- [ ] #3 Restarting a session picks up MCP server configuration changed since the session started, verified against a real changed server list rather than asserted
- [ ] #4 A stop leaves the session stopped with no live process, and is distinguishable in the UI from a conversation that ended on its own
- [ ] #5 A stopped session can be resumed from the UI without losing its conversation
- [ ] #6 A restart or stop requested while a turn is in flight is handled deliberately, interrupting or refusing rather than racing the runner
- [ ] #7 Both actions are reachable from the sidebar context menu on a session row
- [ ] #8 Both actions are recorded in session history, distinguishable from a quota fallback and from a crash
- [ ] #9 Any incompatible daemon RPC change receives explicit review
- [ ] #10 Stop and restart also act on a live session process vsagent does not control (decision 3 in agent-lifecycle.md section 6.9): they confirm first when a turn is in flight and end the process only after verifying its pid plus process start time, then resume the session
- [ ] #11 Stop and restart go through one process-control seam that a per-session supervisor (section 6.9) can later back without changing the RPC or UI
<!-- AC:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05] Part of TASK-96. Decision 6.6: sessions.stop and sessions.restart on the extracted switchProfile path (already on main from TASK-31.7); stopped is a status detail on idle; Codex stop sends turn/interrupt before releasing its lease.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Folded into the TASK-9 agent-lifetime work: the decision-3 'Stop and resume' takeover and the decision-4 lifetime both reuse this task's stop and restart. Dependency on TASK-9 replaced by the reattach spikes TASK-9.1 and TASK-9.2, so the process-control seam reflects their findings. The backlog CLI cannot reparent an existing task, so it stays top-level and is linked by dependency.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 1 on branch worktree-agent-aabf1734083077030 (5bc4118, unmerged): replaceRunner seam in server.ts plus runner-process-control.ts; DaemonServer.restartRunner, idle-only; test/runner-restart.test.ts. Orchestrator ran 67 tests in 7 files, all passed, and tsc was clean. A Sonnet review found: queued sends dropped on reattach failure; double guard release; stale idle check; pending permissions dropped on restart; background-task refusal unverified; thin tests. Fix agent stopped by an unrelated restart; a replacement agent continues.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Review fixes 81be59b merged to main at cfc260b. Orchestrator verified: 74 tests in 7 files passed on the branch; after merge the full daemon suite passed (1150 passed, 5 skipped) and tsc was clean. Docs updated: systemArchitecture.md (runner process control), repoStructure.md, agent-lifecycle.md 6.6 status. Known gap: a session created with a profile but no profileFallbacks has no profileChains entry, so restart starts without its profile. Next increment: sessions.stop/restart RPC (needs explicit review per AC9), stop as an idle status detail, history entries, UI, takeover of unowned processes.

[925043ea-f30c-4ceb-90e8-3dc0cf1171c5] Increment 2 merged to main at 6ae7258 (ba2ba9e profile gap fix via soloProfiles; 15a2569 review fixes: clear solo entry on Codex attach failure, profiles.set uses it as prior entry; 5c04931 test asserts env carry-over and prior profile, confirmed failing without the fix). Orchestrator verified on main: daemon tsc clean; full daemon suite 1170 passed, 5 skipped, 1 failed in test/job-supervisor.test.ts (tiny-chunk index roll), which passed 18/18 three times alone and is untouched by this change. Untested: Codex create/resume solo path and Codex attach-failure cleanup. Docs: agent-lifecycle.md 6.6 status updated; systemArchitecture.md needs no change (no responsibility or interface change). sessions.stop/restart RPC proposal drafted, awaiting user review (AC9); not committed to the design until approved.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-21: moved back to To Do; no work since 2026-10-04. Merged: process-control seam and daemon restartRunner (5bc4118, 81be59b, merged cfc260b), solo-profile restart fix (6ae7258). Not started: sessions.stop/restart RPC (proposal drafted, awaiting owner review per AC9), stopped state, history entries, resume of a stopped session, sidebar menu, MCP pickup check, takeover of unowned processes. No ACs ticked. Next step: owner reviews the RPC proposal.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-10-04 08:12
---
executor: claude; session: 925043ea-f30c-4ceb-90e8-3dc0cf1171c5 (subagent); starting: increment 2, profile gap fix and RPC proposal draft
---
<!-- COMMENTS:END -->
