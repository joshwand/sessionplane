---
id: TASK-96.7
title: Show active background tool runs in the composer and sidebar
status: Done
assignee:
  - '@claude'
created_date: '2026-09-27 23:28'
updated_date: '2026-11-21 02:14'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 204152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Background tool runs (for example a Bash command started with run_in_background in a daemon-hosted Claude session; TaskKind 'tool-run' from packages/daemon/src/runners/tasks.ts kindOf) are invisible where they matter. The composer's background-work area shows subagents only (BackgroundWorkDock.tsx filters kind === 'subagent' at ~line 82; ComposerWorkSummary.tsx ~line 65; work-projection.ts ~lines 201 and 239). TASK-4 removed tool-run rows from the sidebar tree entirely. Observed 2026-09-27: a background daemon test run in a vsagent-hosted session appeared in neither place. Required behavior (user decision): running tool runs appear in the composer background-work area alongside active subagents; in the sidebar they appear only while active and disappear once settled. First confirm whether the Claude SDK emits task_started for background Bash in the daemon-hosted runner (if not, that is the root cause and must be fixed in the daemon).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 Root cause recorded: whether the daemon receives and tracks background Bash as a tool-run task
- [x] #2 A running background tool run appears in the composer background-work area next to active subagents, with its stop control
- [x] #3 A running background tool run appears under its session in the sidebar and is removed once it settles
- [x] #4 Settled tool runs do not appear as sidebar rows; subagent rows are unchanged
- [x] #5 Tests cover tool-run visibility in the composer and the active-only sidebar rule
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [x] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [x] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
[c8ace180-6846-4cd7-a0b8-fdae01380553] Implemented composer + sidebar tool-run visibility (webview/session-view only; daemon root-cause criterion #1 left to the other session). Composer: work-projection.ts backgroundWorkTask() (dock selection) and the useSessionTasks fallback loop now include kind tool-run alongside subagent; ComposerWorkSummary.tsx sessionAgents() likewise, with a RUN/AGENT badge on each session-fallback row; BackgroundWorkDock.tsx badges rows AGENT/RUN and broadens backgroundDescendants(). Aggregate WorkSummary counts (activeTaskCount etc.) for the ready task-tree path stay subagent-only, matching an existing locked test (work-projection.test.ts:66-70); only the session-fallback counting path was broadened, since that is where the reported bug (background Bash invisible) actually occurs. Sidebar: session-view.ts sessionTaskRows() now filters out a tool-run task unless state===running (subagent rows unaffected); hasTaskRows() reuses the same filter. Updated TASK-4-era tests that had assumed a settled tool-run keeps its row (sidebar-model.test.ts busy() fixture, sidebar-view.test.tsx "offers a settled task neither affordance" / "hands the stop back" / "names a task row" tests) and added new coverage: session-view-tree.test.ts (2 tests), background-work-dock.test.tsx (2 tests), composer-work-summary.test.tsx (2 tests). Verified: pnpm -r build clean; pnpm --filter @vsagent/webview test → 48 files / 916 tests passed. Memory: proposing two sentence-level edits to _memory/knowledgeBase/designs/m3-detached-work.md (not applied, per instructions) — see final report for exact text. Left In Progress; not checking acceptance criteria or moving to Done.

[c8ace180-6846-4cd7-a0b8-fdae01380553] Merged webview/session-view part to main. Orchestrator reran session-view (75) and webview (916) tests on main, all passing. m3-detached-work.md terminology table updated. Remaining: AC #1, whether the daemon receives task_started for a run_in_background Bash call in a daemon-hosted session (design unknown 7.8); composer aggregate counts in the ready-tree path stay subagent-only by design of work-projection tests; live check in VS Code.

[01a0f5aa-c71a-7d53-9688-9ae1cd2f722c] executor: codex; diagnostic investigation in main checkout. Live sessions.list for b22cabea-2195-431f-82b7-e2a71e789cb1 confirms attached runner received background Bash task bnwipvp2a (Run PersonFromVid on all 55 videos), but projected state stopped while OS PIDs 3415/3419 remained alive. Running daemon build 8f8ba65.1790627568434 matches installed extension 0.3.5. That revision calls TaskTracker.settleRunning on every result and marks all running tasks stopped. Main already replaces this with settleForegroundRunning in 244ada2, with terminal-state follow-up 6a401ba. No new implementation needed for this reproduction; updated daemon has not been installed/restarted because active work would be interrupted. Architecture/design already describe corrected foreground-only settlement; no durable documentation change needed. AC1 evidence now available; task status and ownership retained.

[7f72e8d6-e782-46fe-a773-5b4e328826e3] Backlog audit 2026-11-20: AC1 ticked on the Codex diagnostic note (daemon received the background Bash task for session b22cabea; settleRunning bug fixed on main by 244ada2 and 6a401ba). Docs: m3-detached-work.md updated at merge. Owner chose to close.
<!-- SECTION:NOTES:END -->

## Comments

<!-- COMMENTS:BEGIN -->
created: 2026-09-28 18:27
---
executor: claude
session: c8ace180-6846-4cd7-a0b8-fdae01380553 (worktree agent)
starting: implement composer/sidebar tool-run visibility per TASK-96.7 revised decision
---
<!-- COMMENTS:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Composer dock and sidebar now show active background tool runs (kind tool-run) alongside subagents, with stop control in the composer and removal once settled. Merged as 6bddce7; session-view 75 and webview 916 tests pass. Daemon tracking of background Bash confirmed by the Codex diagnostic; settleRunning fix is 244ada2/6a401ba.
<!-- SECTION:FINAL_SUMMARY:END -->
