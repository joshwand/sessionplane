---
id: TASK-96.6
title: Show external CLI ownership and lock the composer on verified liveness
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 203152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.8: when a terminal CLI drives a session open in vsagent, the panel says so and disables the composer with a reason, re-enabling when control returns. The lock must follow verified liveness of the external process (pid plus process start time), never a stale session file: a dead terminal session must remain resumable, including after a crash that left its session file behind.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Panel shows ownership changes between vsagent and an external CLI and disables the composer while external
- [ ] #2 A session whose external CLI process is dead is resumable even if its session file remains
- [ ] #3 Tests cover live external ownership, clean exit, and crash with a stale session file
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
