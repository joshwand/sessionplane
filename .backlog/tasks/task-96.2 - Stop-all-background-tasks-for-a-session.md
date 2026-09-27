---
id: TASK-96.2
title: Stop all background tasks for a session
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
updated_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies:
  - TASK-94
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 199152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.1: once interrupt stops only the current turn (TASK-94), users need a way to stop every background task of a session at once, beside the existing per-task stop (sessions.stopTask).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A Stop all tasks action is available where the session's tasks are listed and stops each running background task via the provider's per-task stop
- [ ] #2 The action is disabled with a reason when no tasks are running or the provider cannot stop them
- [ ] #3 A test shows all running tasks receive a stop and the task list settles
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
