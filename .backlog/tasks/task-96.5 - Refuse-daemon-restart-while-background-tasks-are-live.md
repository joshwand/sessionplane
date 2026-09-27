---
id: TASK-96.5
title: Refuse daemon restart while background tasks are live
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 202152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.7: a non-forced daemon restart is refused while runners or background tasks are live; a forced restart lists the sessions and tasks it will end; sessions cut off mid-work show a visible status detail after restart. Related: TASK-56, TASK-9.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 hasLiveWork counts running background tasks
- [ ] #2 Forced restart confirmation lists affected sessions and tasks
- [ ] #3 After restart, sessions whose runner died mid-work show a status detail saying so
- [ ] #4 Tests cover refusal with only background tasks live
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
