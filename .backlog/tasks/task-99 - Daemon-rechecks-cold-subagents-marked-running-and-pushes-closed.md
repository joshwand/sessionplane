---
id: TASK-99
title: Daemon rechecks cold subagents marked running and pushes closed
status: In Progress
assignee:
  - '@claude'
created_date: '2026-09-28 17:45'
updated_date: '2026-09-28 19:02'
labels:
  - bug
  - daemon
dependencies: []
ordinal: 207152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
For sessions with no live runner, packages/daemon/src/cold-tasks.ts marks a subagent 'running' if its sidecar mtime is within SIDECAR_RUNNING_WINDOW_MS (45s), but only re-derives when something re-lists the session, so finished agents stay 'running' indefinitely in clients (session f5a5e4f3-22a6-40ae-bb72-ec854d7a5f05: two agents silent 3.6 and 11.6 min still shown running). runningSessionIds() at ~cold-tasks.ts:151 may be intended for a sweep; check whether it is wired. Decision (user, d0516402-3756-4f0b-8e49-57b1e704c6f1): daemon rechecks on a timer.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 While any cold session has a subagent reported running, the daemon periodically rechecks it without client polling
- [ ] #2 When a sidecar goes quiet past the window, clients receive a pushed update with state closed
- [ ] #3 overlay() ignores runnerState.tasks for a session whose runner is no longer in this.runners, falling back to ColdTaskCache
- [ ] #4 A late onTasksChanged from a detached runner cannot leave subagents reported running indefinitely
- [ ] #5 Daemon tests cover a detached runner's late onTasksChanged falling back to cold-task state and the running-to-closed push
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Fix overlay() in server.ts to prefer runnerState.tasks only while this.runners has the session, else fall back to ColdTaskCache; add daemon tests for the public event path and a planted stale runnerState entry.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[d0516402-3756-4f0b-8e49-57b1e704c6f1] Orchestrator: branch task-99-cold-subagent-recheck (b895e08) not merged; it split the existing 15s tick into a dedicated timer but did not explain the observed bug. Follow-up investigation: the tick and ColdTaskCache work; overlay() in server.ts (~1750-1756) prefers runnerState.tasks whenever an entry exists, and a runner removed from this.runners on 'error' can still fire onTasksChanged (guarded only by isLive() epoch, ~4119-4125, 4245-4249) and recreate runnerState with subagents 'running'. Nothing clears it again, so ColdTaskCache is bypassed forever. In f5a5e4f3 the runner errored at 17:29/17:32Z (the TASK-102 false error) yet a subagent sidecar was written at 17:36Z. Revised scope: fall back to ColdTaskCache when the runner is no longer in this.runners; AC3 (timer stops) dropped as the existing shared tick already covers recheck.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Implementer (worktree agent-aba18258bb8fb5654, commit 8443dd1): overlay() now trusts runnerState.tasks only while the runner is in this.runners. Found updateRunnerState (~3112) already refuses to recreate runnerState for a detached runner, so the late-onTasksChanged resurrection path does not reproduce; the incident's exact mechanism is not pinned down. New test detached-runner-cold-fallback.test.ts fails without the fix (verified by revert). Merged to main as 46162ed. Orchestrator ran pnpm -r build and pnpm -r test: protocol 64, session-view 73, transcript 213, webview 912, daemon 1087 (+5 skipped), extension 436; 0 failures. Superseded branch task-99-cold-subagent-recheck (timer split) not merged.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Docs: updated _memory/basicTruths/systemArchitecture.md (runner abstraction / composer interruption / recursive tasks paragraphs). No design file covers this behavior; no design update needed.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] User decision: keep TASK-99 open and wait for recurrence; add a daemon log line when overlay() ignores runnerState.tasks for a detached runner so the next occurrence shows its source.

[d0516402-3756-4f0b-8e49-57b1e704c6f1] Diagnostic: overlay() now logs once per session '[warn] ignoring stale runner tasks: session=<id>, running=<n>' when a detached runner's list is ignored (97aef82, test isolation fix 3c5d467), merged as d15aa9f. Daemon suite on main: 1094 passed, 5 skipped (a first run had 3 failures in job/task-tree subprocess tests while another agent's suite ran concurrently; all 3 files pass alone and the rerun was clean). Lead for the incident: attach() on resume does not clear an existing runnerState.tasks, so a resumed runner can publish the previous runner's stale 'running' rows as live until its first onTasksChanged; found via test contamination, not yet confirmed as the f5a5e4f3 trigger.
<!-- SECTION:NOTES:END -->
