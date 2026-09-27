---
id: TASK-96.4
title: Recover stalled panel subscriptions with a SessionFeed watchdog
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
parent_task_id: TASK-96
ordinal: 201152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Design decision 6.5: if a session's transcript grows while its feed emits nothing for a bounded period, the daemon resets the reader, republishes a snapshot to subscribers and logs the event. Daemon log retention increases so the next stall leaves evidence. Root cause of the TASK-93 stall is unknown.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Watchdog detects transcript growth without feed output and republishes within a bounded period
- [ ] #2 Each recovery is logged with session id and reader state
- [ ] #3 Daemon log retention covers at least several days of normal use
- [ ] #4 A test simulates a stalled reader and shows recovery
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
