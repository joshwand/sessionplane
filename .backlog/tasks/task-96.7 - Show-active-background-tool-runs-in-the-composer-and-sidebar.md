---
id: TASK-96.7
title: Show active background tool runs in the composer and sidebar
status: To Do
assignee: []
created_date: '2026-09-27 23:28'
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
- [ ] #1 Root cause recorded: whether the daemon receives and tracks background Bash as a tool-run task
- [ ] #2 A running background tool run appears in the composer background-work area next to active subagents, with its stop control
- [ ] #3 A running background tool run appears under its session in the sidebar and is removed once it settles
- [ ] #4 Settled tool runs do not appear as sidebar rows; subagent rows are unchanged
- [ ] #5 Tests cover tool-run visibility in the composer and the active-only sidebar rule
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
