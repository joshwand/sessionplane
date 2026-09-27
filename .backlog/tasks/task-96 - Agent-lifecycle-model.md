---
id: TASK-96
title: Agent lifecycle model
status: To Do
assignee: []
created_date: '2026-09-27 22:37'
labels:
  - lifecycle
dependencies: []
documentation:
  - _memory/knowledgeBase/designs/agent-lifecycle.md
ordinal: 197152
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
One lifecycle model for sessions, turns, runners, background tasks, recursive tasks, detached jobs and panel subscriptions, deciding which user action may end which. Decisions are recorded in section 6 of the design. Existing tasks implementing parts of it: TASK-94 (interrupt spares background agents, 6.1), TASK-93 (interrupt and send delivery and panel stall, 6.3 and 6.5), TASK-46 (explicit stop and restart, 6.6), TASK-9 (editor versus agent lifetime, 6.7).
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 Every decision in design section 6 is implemented by a completed task or explicitly deferred
- [ ] #2 Section 7 unknowns are verified and the design updated
<!-- AC:END -->

## Definition of Done
<!-- DOD:BEGIN -->
- [ ] #1 Review systemArchitecture.md and affected basic truths against the delivered work; update them or record why no update is needed.
- [ ] #2 Record new component designs and reconcile affected design status, decisions, deviations, and remaining gates in _memory/knowledgeBase/designs/; link updates in task notes or explain why no design update is needed.
<!-- DOD:END -->
